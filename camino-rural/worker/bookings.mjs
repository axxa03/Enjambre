import {verifiedRoad,individualDistance} from './detours.mjs';
import {compatibleCargo} from './cargo.mjs';
import {logisticsRoute,RouteSearchLimit} from './planner.mjs';
import {demoPolicy,validatePolicy,transportQuote} from './tariffs.mjs';

const bookingSchema=[
  'CREATE TABLE IF NOT EXISTS match_events(trip TEXT NOT NULL,shipment TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(trip,shipment))',
  'CREATE TABLE IF NOT EXISTS route_events(action_id TEXT NOT NULL,owner TEXT NOT NULL,trip TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(action_id,owner))',
  'CREATE INDEX IF NOT EXISTS route_events_owner ON route_events(owner,at)',
  'CREATE TABLE IF NOT EXISTS policy_events(id INTEGER PRIMARY KEY,at INTEGER NOT NULL,value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS logistics_policy(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS bookings(id TEXT PRIMARY KEY,trip TEXT NOT NULL,shipment TEXT NOT NULL,driver TEXT NOT NULL,neighbor TEXT NOT NULL,
    state TEXT NOT NULL,version INTEGER NOT NULL,expires REAL NOT NULL,amount REAL,proposer TEXT,sector TEXT,plan TEXT,delivery_code TEXT,
    event TEXT NOT NULL,updated REAL NOT NULL,action_id TEXT NOT NULL UNIQUE)`,
  // Una sola asignación por pedido, pero cada pareja puede negociar en paralelo.
  "CREATE UNIQUE INDEX IF NOT EXISTS assigned_shipment ON bookings(shipment) WHERE state NOT IN ('rechazado','vencido','cancelado','liberado','negociación','pendiente de confirmación')",
  "CREATE UNIQUE INDEX IF NOT EXISTS open_pair ON bookings(trip,shipment) WHERE state NOT IN ('rechazado','vencido','cancelado','liberado')",
  'DROP INDEX IF EXISTS one_active_shipment',
  'CREATE TABLE IF NOT EXISTS visible_quotes(trip TEXT NOT NULL,shipment TEXT NOT NULL,available REAL NOT NULL,expires REAL NOT NULL,value TEXT NOT NULL,PRIMARY KEY(trip,shipment))',
  'CREATE TABLE IF NOT EXISTS initial_quotes(booking TEXT PRIMARY KEY,value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS response_terms(booking TEXT PRIMARY KEY,minutes INTEGER NOT NULL,requested INTEGER)',
  'CREATE TABLE IF NOT EXISTS proposal_deadlines(action_id TEXT PRIMARY KEY,expires REAL NOT NULL,proposer TEXT NOT NULL)',
  ...['INSERT','UPDATE'].map(action=>`CREATE TRIGGER IF NOT EXISTS turn_deadline_${action} AFTER ${action} ON bookings BEGIN
    INSERT INTO proposal_deadlines VALUES(new.action_id,new.expires,COALESCE(new.proposer,'sistema')); END`),
  'CREATE INDEX IF NOT EXISTS booked_trip ON bookings(trip,state)',
  `CREATE TABLE IF NOT EXISTS booking_events(id INTEGER PRIMARY KEY,booking TEXT NOT NULL,state TEXT NOT NULL,amount REAL,event TEXT NOT NULL,at REAL NOT NULL,action_id TEXT NOT NULL UNIQUE)`,
  ...['INSERT','UPDATE'].map(action=>`CREATE TRIGGER IF NOT EXISTS booking_history_${action} AFTER ${action} ON bookings
    BEGIN INSERT INTO booking_events(booking,state,amount,event,at,action_id) VALUES(new.id,new.state,new.amount,new.event,new.updated,new.action_id); END`),
  // La notificación y el cambio de reserva se confirman en la misma escritura.
  // Los demás vecinos del viaje reciben el motivo genérico, sin información
  // privada del pedido cuya incorporación o salida modificó su recorrido.
  `CREATE TRIGGER IF NOT EXISTS booking_route_change AFTER UPDATE OF state ON bookings
   WHEN (OLD.state IN ('confirmado','retiro pendiente','retirado','en tránsito','incidencia')) <>
        (NEW.state IN ('confirmado','retiro pendiente','retirado','en tránsito','incidencia'))
   BEGIN INSERT OR IGNORE INTO route_events(action_id,owner,trip,at)
     SELECT NEW.action_id,recipient,NEW.trip,NEW.updated FROM
       (SELECT NEW.driver AS recipient UNION SELECT NEW.neighbor UNION SELECT neighbor FROM bookings
         WHERE trip=NEW.trip AND state IN ('confirmado','retiro pendiente','retirado','en tránsito','incidencia'));
   END`,
  // Una cancelación reglamentaria sólo genera historial. Una eventual
  // política progresiva requiere niveles definidos y una revisión explícita
  // de un evento concreto. La demo no crea niveles ni aplica sanciones.
  `CREATE TABLE IF NOT EXISTS penalty_levels(level INTEGER PRIMARY KEY CHECK(level>0),title TEXT NOT NULL,
    reviewed_occurrences INTEGER NOT NULL CHECK(reviewed_occurrences>0),policy_version TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS cancellation_reviews(event_id INTEGER PRIMARY KEY REFERENCES booking_events(id),
    outcome TEXT NOT NULL CHECK(outcome IN ('justificada','injustificada')),reviewed_at INTEGER NOT NULL,
    reason TEXT NOT NULL,level INTEGER REFERENCES penalty_levels(level))`,
  'CREATE TABLE IF NOT EXISTS matching_errors(id INTEGER PRIMARY KEY,trip TEXT,shipment TEXT,message TEXT NOT NULL,at REAL NOT NULL)',
  'CREATE TABLE IF NOT EXISTS reschedules(booking TEXT PRIMARY KEY,trip TEXT NOT NULL,proposed_at REAL NOT NULL)',
  'CREATE TABLE IF NOT EXISTS reschedule_times(booking TEXT PRIMARY KEY,starts REAL NOT NULL,ends REAL NOT NULL,return_starts REAL)',
  'CREATE TABLE IF NOT EXISTS notice_phases(id TEXT PRIMARY KEY,phase TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS trip_plans(trip TEXT PRIMARY KEY,revision TEXT NOT NULL,value TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS proof_images(event_id TEXT PRIMARY KEY,booking TEXT NOT NULL,content TEXT NOT NULL)'
];
const schemaReady=new WeakSet();
export async function ensureBookings(db){
  if(schemaReady.has(db))return;
  // D1 vincula cada operación a la solicitud que la inició. Si se cancela,
  // otra solicitud puede repetir el DDL idempotente en su propio contexto.
  for(const sql of bookingSchema)await db.prepare(sql).bind().run();
  schemaReady.add(db);
}
export async function bookingRows(db,sql,...args){return (await db.prepare(sql).bind(...args).all()).results;}
export async function currentPolicy(db){
  const [record]=await bookingRows(db,'SELECT value FROM logistics_policy WHERE id=1');
  return record?validatePolicy(JSON.parse(record.value)):demoPolicy;
}
export const activeLoads=['confirmado','retiro pendiente','retirado','en tránsito','incidencia'];
const positiveMoney=n=>Number.isFinite(n)&&n>=0&&Number.isSafeInteger(Math.round(n*100))&&Math.abs(n*100-Math.round(n*100))<1e-6;
const minimumTurnMinutes=20;
const turnLengthIsValid=(minutes,now)=>Number.isSafeInteger(minutes)&&minutes>=minimumTurnMinutes&&Number.isSafeInteger(now+minutes*60000);
const bookingUUID=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export const bookingError=(message,status=400)=>Response.json({error:message},{status});
export const bookingResult=value=>Response.json(value,{headers:{'Cache-Control':'no-store'}});

// La consulta vial ocurre fuera de SQLite. Al escribir se comprueba que el
// itinerario evaluado siga publicado, con sus horarios y regreso intactos.
const checkedTripExists=`EXISTS(SELECT 1 FROM notices t JOIN notice_capacity c ON c.notice_id=t.id
  WHERE t.id=? AND t.starts=? AND t.ends=? AND t.starts>?
    AND json_extract(c.details,'$.returnStarts') IS ?
    AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=t.id AND p.phase IN ('en curso','cancelado','finalizado')))`;
const checkedTripArgs=(trip,now)=>[trip.id,trip.starts,trip.ends,now,trip.returnStarts??null];

export async function noticeRecord(db,id){
  const [row]=await bookingRows(db,`SELECT n.*,c.volume_m3 AS volume,c.details FROM notices n JOIN notice_capacity c ON c.notice_id=n.id WHERE n.id=?`,id);
  if(!row)throw Error('El aviso necesita datos de carga y ubicaciones para coordinar un traslado.');
  return {...JSON.parse(row.details),...row,details:undefined};
}
export function selectCompartment(trip,order,booked,policy){
  compatibleCargo(order,trip,policy);
  const kg=booked.reduce((sum,b)=>sum+b.kg,0),volume=booked.reduce((sum,b)=>sum+b.volume,0);
  if(kg+order.kg>trip.kg||volume+order.volume>trip.volume)throw Error('El conjunto supera la capacidad ofrecida.');
  const upright=order.cargo?.needs.includes('posición vertical');
  // La carga vertical sólo gira sobre el piso. La altura debe comparar
  // contra la altura útil del sector, aunque el bulto quepa acostado.
  const horizontal=[order.lengthM,order.widthM];
  const dims=(upright?horizontal:[...horizontal,order.heightM]).sort((a,b)=>a-b);
  for(const c of trip.vehicle.compartments){
    const load=trip.loads.find(l=>l.name===c.name);
    if(!load?.available)continue;
    // En fichas antiguas solo se conocen las dimensiones exteriores. El
    // viajante deberá verificar la abertura y el encaje antes de aceptar.
    const height=c.heightM??trip.vehicle.heightM;
    const floor=[c.lengthM??trip.vehicle.lengthM,c.widthM??trip.vehicle.widthM];
    const box=(upright?floor:[...floor,height]).sort((a,b)=>a-b);
    if((upright&&order.heightM>height)||dims.some((d,i)=>d>box[i]))continue;
    const reserved=booked.filter(b=>b.sector===c.name);
    if(reserved.reduce((n,b)=>n+b.kg,load.kg)+order.kg<=c.maxKg&&reserved.reduce((n,b)=>n+b.volume,load.volumeM3)+order.volume<=c.volumeM3)return c.name;
  }
  throw Error('El pedido no cabe en los sectores disponibles.');
}
export class IncompatibleOffer extends Error {}
async function assess(db,env,trip,order,policy){
  if(trip.kind!=='oferta'||order.kind!=='pedido'||trip.owner===order.owner)throw new IncompatibleOffer('Se necesita un viaje y un pedido de perfiles distintos.');
  const unavailable=await bookingRows(db,"SELECT id FROM notice_phases WHERE id IN (?,?) AND phase IN ('en curso','cancelado','finalizado')",trip.id,order.id);
  if(unavailable.length)throw new IncompatibleOffer('El viaje o el pedido ya no admite solicitudes.');
  if(trip.starts<=Date.now()||Math.max(trip.starts,order.starts)>Math.min(trip.ends,order.ends))throw new IncompatibleOffer('Los horarios no permiten incorporar el pedido.');
  const tripRows=await bookingRows(db,'SELECT id,shipment,state,version,sector,amount FROM bookings WHERE trip=? ORDER BY rowid',trip.id);
  const confirmed=tripRows.filter(b=>activeLoads.includes(b.state));
  const items=await Promise.all(confirmed.map(async b=>({...await noticeRecord(db,b.shipment),sector:b.sector})));
  let sector;
  try{sector=selectCompartment(trip,order,items,policy);}catch(error){throw new IncompatibleOffer(error.message);}
  const plan=await logisticsRoute(trip,[...items,order],env);
  const individual=items.length?await logisticsRoute(trip,[order],env):plan;
  // Las confirmaciones concurrentes alteran esta suma monotónica. SQLite
  // vuelve a comprobarla dentro del UPDATE antes de reservar el sector.
  return {plan,individual,sector,revision:tripRows.reduce((n,b)=>n+b.version,0),income:confirmed.reduce((n,b)=>n+b.amount,0),minimum:trip.minimumFee};
}

async function priceOffer(db,env,trip,order,individual,policy,saveBase=true){
  // Para confirmar o reprogramar se valida la matriz vial, sin volver a
  // calcular la tarifa ya acordada ni depender de la geometría para cotizar.
  if(!trip.baseGeometry?.length||trip.baseDistanceM==null){
    // Un aviso antiguo o publicado durante una caída fija su referencia en
    // la primera verificación. Dos consultas concurrentes reutilizan al ganador.
    const base=await verifiedRoad(individual.stops.filter(s=>!s.orderId),env);
    if(saveBase){
      await db.prepare(`UPDATE notice_capacity SET details=json_set(details,'$.baseGeometry',json(?),'$.baseDistanceM',?)
        WHERE notice_id=? AND (json_extract(details,'$.baseGeometry') IS NULL OR json_extract(details,'$.baseDistanceM') IS NULL)`)
        .bind(JSON.stringify(base.geometry.coordinates),base.distance,trip.id).run();
      trip=await noticeRecord(db,trip.id);
    }else trip={...trip,baseGeometry:base.geometry.coordinates,baseDistanceM:base.distance};
  }
  return transportQuote(trip,order,await individualDistance(trip,individual,env),policy);
}

// Las sugerencias reutilizan la evaluación vial y tarifaria completa sin
// abrir turnos ni fijar la ruta base en la base de datos. La entrega se
// estima con todas las reservas, aunque la tarifa siga siendo individual.
export async function previewTripQuote(db,env,trip,order,policy){
  const {plan,individual}=await assess(db,env,trip,order,policy);
  const quote=await priceOffer(db,env,trip,order,individual,policy,false);
  return {amount:quote.amount,condition:quote.amount==null?"Precio a convenir.":undefined,starts:trip.starts,origin:trip.origin,destination:trip.destination,
    extraKm:(quote.distances?quote.distances.inside+quote.distances.outside+quote.distances.delivery:individual.extraMeters)/1000,
    deliveryAt:plan.stops.find(stop=>stop.orderId===order.id&&stop.label==='Entrega')?.arrival};
}

export async function expireBookings(db,now){
  await db.prepare(`UPDATE bookings SET state='vencido',version=version+1,event='Venció el plazo de respuesta',updated=?,action_id=lower(hex(randomblob(16)))
    WHERE expires<=? AND state IN ('negociación','pendiente de confirmación')`).bind(now,now).run();
}
async function bookingBoard(db,owner){
  const deals=await bookingRows(db,`SELECT id,trip,shipment,state,version,expires,amount,proposer,sector,event,updated,(SELECT requested FROM response_terms WHERE booking=bookings.id) AS requestedMinutes,
    (SELECT detail FROM notices WHERE id=shipment) AS shipmentLabel,(SELECT starts FROM notices WHERE id=trip) AS starts,
    (SELECT kg FROM notices WHERE id=shipment) AS kg,
    (SELECT details FROM notice_capacity WHERE notice_id=shipment) AS cargo,
    (SELECT json_extract(details,'$.vehicle.restrictions') FROM notice_capacity WHERE notice_id=trip) AS restrictions,
    (SELECT r.trip FROM reschedules r WHERE r.booking=bookings.id) AS proposedTrip,
    (SELECT COALESCE(s.starts,n.starts) FROM reschedules r JOIN notices n ON n.id=r.trip LEFT JOIN reschedule_times s ON s.booking=r.booking WHERE r.booking=bookings.id) AS proposedStart,
    CASE WHEN driver=? THEN 'viajante' ELSE 'vecino' END AS role,
    CASE WHEN neighbor=? AND state IN ('confirmado','retiro pendiente','retirado','en tránsito','incidencia') THEN delivery_code END AS code
    FROM bookings WHERE driver=? OR neighbor=? ORDER BY updated DESC`,owner,owner,owner,owner);
  const history=await bookingRows(db,`SELECT e.booking,e.state,e.amount,e.event,e.at,d.expires,d.proposer,p.event_id AS photo FROM booking_events e
    JOIN bookings b ON b.id=e.booking LEFT JOIN proposal_deadlines d ON d.action_id=e.action_id LEFT JOIN proof_images p ON p.event_id=e.action_id
    WHERE b.driver=? OR b.neighbor=? ORDER BY e.id DESC`,owner,owner);
  const notifications=await bookingRows(db,`SELECT m.at,'match' AS kind,
      CASE WHEN t.owner=? THEN t.detail ELSE s.detail END AS label FROM match_events m
      JOIN notices t ON m.trip=t.id JOIN notices s ON m.shipment=s.id WHERE t.owner=? OR s.owner=?
    UNION ALL SELECT r.at,'route',CASE WHEN n.owner=? THEN n.detail ELSE NULL END FROM route_events r
      JOIN notices n ON n.id=r.trip WHERE r.owner=? ORDER BY at DESC`,owner,owner,owner,owner,owner);
  return {notifications,deals:deals.map(({cargo,restrictions,...deal})=>{
    const c=JSON.parse(cargo)??{};
    return {...deal,cargo:c.cargo??null,partiallyDeclared:c.partiallyDeclared===true,restrictions:JSON.parse(restrictions??'[]'),quantity:c.quantity,
      dimensions:[c.lengthM,c.widthM,c.heightM],unknownHours:(c.pickups??[]).filter(p=>p.merchant&&!p.hoursConfirmed).length};
  }),history,alternativeTrips:await bookingRows(db,`SELECT id,detail,starts FROM notices
    WHERE owner=? AND kind='oferta' AND starts>? AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=notices.id AND p.phase IN ('en curso','cancelado','finalizado')) ORDER BY starts`,owner,Date.now())};
}
function deliveryCode(){
  const bytes=crypto.getRandomValues(new Uint32Array(1));
  return String(bytes[0]%100000000).padStart(8,'0');
}
function validatePhoto(image){
  if(image==null)return true;
  return typeof image==='string'&&image.length<=900000&&/^data:image\/(jpeg;base64,\/9j\/|png;base64,iVBORw0KGgo)[A-Za-z0-9+/]+={0,2}$/.test(image);
}
export async function bookingApi(request,env){
  const owner=request.headers.get('X-Notebook');
  if(!bookingUUID(owner))return bookingError('Falta tu perfil de navegador.',401);
  const db=env.DB,now=Date.now();
  await ensureBookings(db);await expireBookings(db,now);
  if(request.method==='GET'){
    const photo=new URL(request.url).searchParams.get('photo');
    if(photo){
      const [proof]=await bookingRows(db,'SELECT p.content FROM proof_images p JOIN bookings b ON b.id=p.booking WHERE p.event_id=? AND (b.driver=? OR b.neighbor=?)',photo,owner,owner);
      return proof?bookingResult(proof):bookingError('Comprobante no disponible.',404);
    }
    return bookingResult(await bookingBoard(db,owner));
  }
  if(request.method!=='POST')return bookingError('Método inválido.',405);
  let input;
  try{input=await request.json();}catch{return bookingError('Solicitud inválida.');}
  if(!input||!bookingUUID(input.actionId))return bookingError('Falta el identificador de operación.');
  const policy=await currentPolicy(db);
  const repeat=await bookingRows(db,'SELECT e.id FROM booking_events e JOIN bookings b ON e.booking=b.id WHERE e.action_id=? AND (b.neighbor=? OR b.driver=?)',input.actionId,owner,owner);
  if(repeat.length)return bookingResult(await bookingBoard(db,owner));
  try{
    if(['consultar','seleccionar','descartar'].includes(input.action)){
      const trip=await noticeRecord(db,input.trip),order=await noticeRecord(db,input.shipment);
      if(order.owner!==owner)return bookingError('Solo el titular puede solicitar esta oferta.',403);
      const [selected]=await bookingRows(db,"SELECT id FROM bookings WHERE shipment=? AND state NOT IN ('rechazado','vencido','cancelado','liberado') AND (trip=? OR state NOT IN ('negociación','pendiente de confirmación'))",order.id,trip.id);
      const [declined]=await bookingRows(db,"SELECT id FROM bookings WHERE shipment=? AND trip=? AND state='rechazado' AND event<>'Asignado a otro viajante'",order.id,trip.id);
      if(declined)return bookingError('Esta oferta fue rechazada.',409);
      if(selected)return bookingError('El pedido ya tiene una oferta seleccionada.',409);
      let assessment;
      let visible;
      try{
        assessment=await assess(db,env,trip,order,policy);
        [visible]=await bookingRows(db,'SELECT * FROM visible_quotes WHERE trip=? AND shipment=?',trip.id,order.id);
        if(!visible){
          const quote=await priceOffer(db,env,trip,order,assessment.individual,policy);
          // El reloj comienza cuando se puede mostrar el precio. Recargar el
          // panel reutiliza el importe y el plazo de la primera consulta.
          const issued=Date.now();
          await db.prepare(`INSERT OR IGNORE INTO visible_quotes
            SELECT ?,?,?,?,? WHERE ${checkedTripExists}
            AND EXISTS(SELECT 1 FROM notices WHERE id=? AND starts=? AND ends=?)
            AND NOT EXISTS(SELECT 1 FROM notice_phases WHERE id=? AND phase IN ('en curso','cancelado','finalizado'))`)
            .bind(trip.id,order.id,issued,issued+minimumTurnMinutes*60000,JSON.stringify(quote),...checkedTripArgs(trip,issued),order.id,order.starts,order.ends,order.id).run();
          [visible]=await bookingRows(db,'SELECT * FROM visible_quotes WHERE trip=? AND shipment=?',trip.id,order.id);
        }
      }catch(e){
        await db.prepare('INSERT INTO matching_errors(trip,shipment,message,at) VALUES(?,?,?,?)').bind(trip.id,order.id,e.message,now).run();throw e;
      }
      const {individual:plan,minimum,income}=assessment;
      if(!visible)return bookingError('El viaje o el pedido cambió. Volvé a consultar la oferta.',409);
      if(visible.expires<=Date.now())return bookingError('Venció esta oferta inicial. Podés continuar con otros viajantes.',409);
      const quote=JSON.parse(visible.value);
      if(input.action==='consultar')return bookingResult({quote:{amount:quote.amount,condition:quote.amount==null?"Precio a convenir.":undefined},expires:visible.expires,
        // El vecino compara su propia entrega. La recaudación, las paradas y
        // los horarios de otros participantes siguen dentro del servidor.
        deliveryAt:plan.stops.find(s=>s.orderId===order.id&&s.label==='Entrega')?.arrival,
        meetsMinimum:quote.amount==null?null:income+quote.amount>=minimum,
        durationMinutes:plan.durationMinutes,extraKm:quote.distances?(quote.distances.inside+quote.distances.outside+quote.distances.delivery)/1000:plan.marginalMeters/1000,
        conditions:['El viajante debe verificar el encaje y aceptar el pedido.',...(order.partiallyDeclared?['Contenido parcialmente declarado. El viajante debe aceptar expresamente.']:[]),...(order.pickups??[]).filter(p=>p.merchant&&!p.hoursConfirmed).map(p=>'Horario sin confirmar: '+p.name),...(trip.vehicle.restrictions??[])]});
      const requestedMinutes=input.waitMinutes===undefined?minimumTurnMinutes:input.waitMinutes;
      if(!turnLengthIsValid(requestedMinutes,Date.now()))throw Error('El plazo mínimo es de 20 minutos.');
      const proposed=input.proposal!=null;
      const amount=proposed?input.proposal:quote.amount;
      if(input.expectedAmount!=null&&quote.amount!==input.expectedAmount)return bookingError('La tarifa cambió. Consultá nuevamente la oferta.',409);
      if(!positiveMoney(amount))throw Error('Indicá una propuesta de transporte o configurá la tarifa inicial.');
      const availableAt=Date.now(),expires=availableAt+minimumTurnMinutes*60000,id=crypto.randomUUID();
      const state=input.action==='descartar'?'rechazado':proposed?'negociación':'pendiente de confirmación';
      const insert=db.prepare(`INSERT INTO bookings(id,trip,shipment,driver,neighbor,state,version,expires,amount,proposer,event,updated,action_id)
        SELECT ?,?,?,?,?,?,1,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM notice_phases WHERE id=? AND phase IN ('en curso','cancelado','finalizado'))
        AND ${checkedTripExists}
        AND NOT EXISTS(SELECT 1 FROM bookings WHERE shipment=? AND state NOT IN ('negociación','pendiente de confirmación','rechazado','cancelado','liberado','vencido'))
        AND EXISTS(SELECT 1 FROM visible_quotes WHERE trip=? AND shipment=? AND available=? AND expires>?)
        AND EXISTS(SELECT 1 FROM notices WHERE id=? AND starts=? AND ends=?)`).bind(id,trip.id,order.id,trip.owner,owner,state,expires,amount,proposed?'vecino':'sistema',state==='rechazado'?'Oferta inicial rechazada':'Oferta seleccionada por el vecino',availableAt,input.actionId,order.id,...checkedTripArgs(trip,availableAt),order.id,trip.id,order.id,visible.available,availableAt,order.id,order.starts,order.ends);
      const [inserted]=await db.batch([insert,db.prepare("INSERT INTO initial_quotes SELECT id,? FROM bookings WHERE id=?").bind(JSON.stringify({...quote,available:visible.available,expires:visible.expires}),id),
        db.prepare('DELETE FROM visible_quotes WHERE trip=? AND shipment=? AND EXISTS(SELECT 1 FROM bookings WHERE id=?)').bind(trip.id,order.id,id),db.prepare('INSERT INTO response_terms SELECT id,?,? FROM bookings WHERE id=?').bind(minimumTurnMinutes,requestedMinutes>minimumTurnMinutes?requestedMinutes:null,id)]);
      if(!(inserted.meta?.changes??inserted.changes))return bookingError('El viaje o el pedido cambió. Actualizá la oferta.',409);
    }else{
      const [b]=await bookingRows(db,'SELECT * FROM bookings WHERE id=? AND (driver=? OR neighbor=?)',input.id,owner,owner);
      if(!b)return bookingError('Solicitud no disponible.',404);
      if(input.version!==b.version)return bookingError('La solicitud cambió. Actualizá el panel.',409);
      const role=b.driver===owner?'viajante':'vecino',trip=await noticeRecord(db,b.trip);
      const pending=['negociación','pendiente de confirmación'].includes(b.state);
      let state=b.state,amount=b.amount,sector=b.sector,plan=b.plan,code=b.delivery_code,proposer=b.proposer,revision=null,event;
      let alternate=null;
      switch(input.action){
        case 'proponer':
          if(!pending||b.state==='pendiente de confirmación'&&b.proposer!=='sistema'||b.proposer==='sistema'&&role!=='viajante'||b.proposer===role||!positiveMoney(input.amount))throw Error('Propuesta fuera de turno o monto inválido.');
          state='negociación';amount=input.amount;proposer=role;event='Propuesta de transporte del '+role;break;
        case 'acordar':
          if(b.state!=='negociación'||b.proposer===role)throw Error('No hay una propuesta de la otra parte.');
          state='pendiente de confirmación';event='Precio acordado por ambas partes';break;
        case 'rechazar':
          if(!pending)throw Error('La solicitud ya fue resuelta.');
          state='rechazado';event='Solicitud rechazada por el '+role;break;
        case 'confirmar':{
          if(role!=='viajante'||b.state!=='pendiente de confirmación'||input.acceptRestrictions!==true)throw Error('El viajante debe verificar carga, restricciones y acuerdo antes de confirmar.');
          const shipment=await noticeRecord(db,b.shipment);
          if(shipment.partiallyDeclared&&input.acceptPartial!==true)throw Error('Confirmá expresamente que aceptás el contenido parcialmente declarado.');
          const assessed=await assess(db,env,trip,shipment,policy);
          sector=assessed.sector;plan=JSON.stringify(assessed.plan);revision=assessed.revision;code=deliveryCode();
          state='confirmado';event='Viajante confirmó carga y ruta. Pago de transporte simulado registrado.';break;
        }
        case 'cancelar':
          if(!['confirmado','retiro pendiente'].includes(b.state)||now>trip.starts-3600000)throw Error('La cancelación ordinaria cierra una hora antes de salir.');
          state='cancelado';event='Cancelación registrada por el '+role;break;
        case 'incidencia':
          if(!activeLoads.includes(b.state)||b.state==='incidencia'||!['Problema mecánico','Camino cortado','Emergencia','Clima','Otro'].includes(input.cause))throw Error('Seleccioná una causa para un traslado activo.');
          state='incidencia';event='Incidencia: '+input.cause+' ('+role+')';break;
        case 'reanudar':{
          if(b.state!=='incidencia'||role!=='viajante')throw Error('El viajante puede reanudar una incidencia abierta.');
          // Volver a la última etapa anterior al incidente conserva la custodia
          // y evita registrar un segundo retiro para un objeto ya retirado.
          const [prior]=await bookingRows(db,"SELECT state FROM booking_events WHERE booking=? AND state<>'incidencia' ORDER BY id DESC LIMIT 1",b.id);
          if(!prior||!activeLoads.includes(prior.state))throw Error('No se pudo identificar la etapa previa.');
          state=prior.state;event='Incidencia resuelta. Continúa el traslado en su etapa anterior';break;
        }
        case 'reprogramar':
        case 'aceptar reprogramación':{
          if(b.state!=='incidencia')throw Error('Se requiere una incidencia abierta.');
          const [custody]=await bookingRows(db,"SELECT id FROM booking_events WHERE booking=? AND state='retirado' LIMIT 1",b.id);
          if(custody)throw Error('El objeto ya está en custodia. Reanudá el traslado al resolver la incidencia.');
          if(input.action==='reprogramar'){
            if(role!=='viajante'||!bookingUUID(input.trip)||input.trip===b.trip)throw Error('Elegí otro viaje propio ya previsto.');
            alternate=await noticeRecord(db,input.trip);
          }else{
            if(role!=='vecino')throw Error('El vecino debe aceptar el cambio.');
            const [proposal]=await bookingRows(db,`SELECT r.trip,s.starts,s.ends,s.return_starts FROM reschedules r
              LEFT JOIN reschedule_times s ON s.booking=r.booking WHERE r.booking=?`,b.id);
            if(!proposal)throw Error('Falta una propuesta de reprogramación.');
            alternate=await noticeRecord(db,proposal.trip);
            // El usuario acepta los horarios que vio al recibir la propuesta.
            // Una propuesta antigua sin esa copia se debe volver a emitir.
            if(proposal.starts!==alternate.starts||proposal.ends!==alternate.ends||proposal.return_starts!==(alternate.returnStarts??null))
              return bookingError('Cambiaron los horarios del viaje alternativo. El viajante debe volver a proponerlo.',409);
          }
          if(alternate.owner!==b.driver||alternate.kind!=='oferta')throw Error('El viaje alternativo debe pertenecer al viajante.');
          revision=(await assess(db,env,alternate,await noticeRecord(db,b.shipment),policy)).revision;
          if(input.action==='reprogramar'){event='Viajante propuso reprogramar en otro viaje previsto';}
          else{
            if(!turnLengthIsValid(input.waitMinutes,Date.now()))throw Error('Indicá al menos 20 minutos para la nueva confirmación.');
            state='liberado';event='Vecino aceptó la reprogramación. Solicitud trasladada al viaje alternativo';
          }
          break;
        }
        case 'liberar':
          if(b.state!=='incidencia')throw Error('Se requiere una incidencia abierta.');
          if((await bookingRows(db,"SELECT id FROM booking_events WHERE booking=? AND state='retirado' LIMIT 1",b.id)).length)throw Error('El objeto ya está en custodia; resolvé la incidencia y completá la entrega.');
          state='liberado';event='Pedido liberado por incidencia, sin penalidad automática';break;
        default:{
          const next={preparar:['confirmado','retiro pendiente'],retirar:['retiro pendiente','retirado'],iniciar:['retirado','en tránsito'],entregar:['en tránsito','entregado'],finalizar:['entregado','finalizado']}[input.action];
          if(!next||role!=='viajante'||b.state!==next[0])throw Error('Transición de estado no permitida.');
          if(input.action==='entregar'&&input.code!==code)throw Error('Código de entrega incorrecto.');
          state=next[1];event=state==='finalizado'?'Finalizado. Liquidación de transporte simulada.':'Viajante registró el estado '+state;break;
        }
      }
      if(!validatePhoto(input.photo)||(input.photo&&!['retirar','entregar','incidencia'].includes(input.action)))throw Error('Comprobante fotográfico inválido.');
      const [terms]=await bookingRows(db,'SELECT * FROM response_terms WHERE booking=?',b.id);
      const agreed=input.acceptLonger===true&&role==='viajante'&&terms?.requested?terms.requested:terms?.minutes??minimumTurnMinutes;
      const newTurn=['proponer','acordar'].includes(input.action);
      const changedAt=Date.now();
      const expires=newTurn?changedAt+agreed*60000:b.expires;
      const checkedTrip=alternate??trip;
      const update=db.prepare(`UPDATE bookings SET expires=?,state=?,amount=?,sector=?,plan=?,delivery_code=?,proposer=?,event=?,updated=?,action_id=?,version=version+1
        WHERE id=? AND version=? AND (? IS NULL OR (
          ?=COALESCE((SELECT SUM(version) FROM bookings WHERE trip=?),0) AND ${checkedTripExists}))
        AND (state NOT IN ('negociación','pendiente de confirmación') OR expires>?)`)
        .bind(expires,state,amount,sector,plan,code,proposer,event,changedAt,input.actionId,b.id,b.version,revision,revision,checkedTrip.id,...checkedTripArgs(checkedTrip,changedAt),changedAt);
      const writes=[update];
      if(newTurn&&agreed===terms?.requested)writes.push(db.prepare('UPDATE response_terms SET minutes=?,requested=NULL WHERE booking=? AND EXISTS(SELECT 1 FROM bookings WHERE id=? AND action_id=?)').bind(agreed,b.id,b.id,input.actionId));
      // El cierre de competidores y la reserva del ganador comparten transacción.
      if(state==='confirmado')writes.push(db.prepare(`UPDATE bookings SET state='rechazado',version=version+1,event='Asignado a otro viajante',updated=?,action_id=lower(hex(randomblob(16)))
        WHERE shipment=? AND id<>? AND state IN ('negociación','pendiente de confirmación') AND EXISTS(SELECT 1 FROM bookings WHERE id=? AND action_id=?)`).bind(changedAt,b.shipment,b.id,b.id,input.actionId));
      if(state==='confirmado')writes.push(db.prepare('DELETE FROM visible_quotes WHERE shipment=? AND EXISTS(SELECT 1 FROM bookings WHERE id=? AND action_id=?)').bind(b.shipment,b.id,input.actionId));
      if(input.action==='reprogramar'){
        writes.push(db.prepare(`INSERT INTO reschedules SELECT id,?,? FROM bookings WHERE id=? AND action_id=?
          ON CONFLICT(booking) DO UPDATE SET trip=excluded.trip,proposed_at=excluded.proposed_at`).bind(alternate.id,changedAt,b.id,input.actionId));
        writes.push(db.prepare(`INSERT INTO reschedule_times SELECT id,?,?,? FROM bookings WHERE id=? AND action_id=?
          ON CONFLICT(booking) DO UPDATE SET starts=excluded.starts,ends=excluded.ends,return_starts=excluded.return_starts`)
          .bind(alternate.starts,alternate.ends,alternate.returnStarts??null,b.id,input.actionId));
      }
      if(input.action==='aceptar reprogramación'){
        const expires=changedAt+minimumTurnMinutes*60000,newBooking=crypto.randomUUID();
        // Liberar el original y crear el pendiente se confirman juntos. El
        // índice de pedido activo excluye dos asignaciones en simultáneo.
        writes.push(db.prepare(`INSERT INTO bookings(id,trip,shipment,driver,neighbor,state,version,expires,amount,proposer,event,updated,action_id)
          SELECT ?,?,shipment,driver,neighbor,'pendiente de confirmación',1,?,amount,'sistema','Reprogramado: el viajante debe confirmar nuevamente',?,? FROM bookings WHERE id=? AND action_id=?`)
          .bind(newBooking,alternate.id,expires,changedAt,crypto.randomUUID(),b.id,input.actionId));
        writes.push(db.prepare('INSERT INTO response_terms SELECT id,?,? FROM bookings WHERE id=?')
          .bind(minimumTurnMinutes,input.waitMinutes>minimumTurnMinutes?input.waitMinutes:null,newBooking));
      }
      if(b.state==='incidencia'&&state!=='incidencia'){
        for(const table of ['reschedules','reschedule_times'])writes.push(db.prepare(`DELETE FROM ${table}
          WHERE booking=? AND EXISTS(SELECT 1 FROM bookings WHERE id=? AND action_id=?)`).bind(b.id,b.id,input.actionId));
      }
      if(input.photo)writes.push(db.prepare('INSERT INTO proof_images SELECT ?,id,? FROM bookings WHERE id=? AND action_id=?').bind(input.actionId,input.photo,b.id,input.actionId));
      const [result]=await db.batch(writes);
      if((result.meta?.changes??result.changes)===0)return bookingError('Cambió el viaje o venció la solicitud. Actualizá el panel.',409);
    }
    return bookingResult(await bookingBoard(db,owner));
  }catch(e){
    if(e instanceof RouteSearchLimit)return bookingError(e.message,503);
    if(/UNIQUE constraint/.test(e.message))return bookingError('Este pedido ya tiene una solicitud activa.',409);
    return bookingError(e.message);
  }
}
