import {checkDeclaration,cargoClasses,cargoConditions} from './cargo.mjs';
import {ensureBookings,currentPolicy,expireBookings,selectCompartment,activeLoads,noticeRecord,IncompatibleOffer,previewTripQuote} from './bookings.mjs';
import {argentinaInstant,orderStops} from './calendar.mjs';
import {orderedCorridor} from './geography.mjs';
import {roadRoute} from './routes.mjs';
import {offerCapacity,positiveMeasure,readOwnedVehicle} from './vehicles.mjs';
import {logisticsRoute,NoFeasibleRoute,RouteSearchLimit} from './planner.mjs';
// Las sugerencias admiten desvíos más amplios que el corredor tarifario de 2 km.
const discoveryRadiusKm=5;
// Only corridor-level fields reach the matcher. Addresses and conversation text stay out of public results.
function town(value){
  return value.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').replace(/^amstromg$/,'armstrong');
}
const invalid=(message,status=400)=>Response.json({error:message},{status});
const validPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;

function orderCapacity(n,policy,estimateConfirmed){
  if(!Number.isSafeInteger(n.quantity)||n.quantity<1||![n.lengthM,n.widthM,n.heightM].every(positiveMeasure))throw Error('Indicá cantidad y tres dimensiones positivas por unidad.');
  // La cotización preliminar también reserva el máximo estimado. La
  // confirmación explícita se exige al publicar, nunca al consultar precios.
  const measures={kg:n.kg,lengthM:n.lengthM,widthM:n.widthM,heightM:n.heightM};
  let estimate=null;
  if(n.estimate!=null){
    const bounds=n.estimate;
    if(typeof bounds!=='object'||Array.isArray(bounds)||!Object.keys(bounds).length||
       Object.entries(bounds).some(([key,value])=>!Object.hasOwn(measures,key)||!positiveMeasure(value)||value<=measures[key])||!estimateConfirmed)
      throw Error('Confirmá un máximo mayor que cada medida estimada antes de publicar.');
    estimate={reported:{...measures},bounds:{...bounds}};
    Object.assign(measures,bounds);
  }
  if(!positiveMeasure(measures.kg)||measures.kg>100000)throw Error('Revisá el peso máximo del pedido.');
  const volume=n.quantity*measures.lengthM*measures.widthM*measures.heightM;
  if(!positiveMeasure(volume))throw Error('Revisá el volumen total.');
  if(n.partiallyDeclared!==undefined&&typeof n.partiallyDeclared!=='boolean')throw Error('Revisá si el contenido está parcialmente declarado.');
  const cargo=checkDeclaration(n.cargo,policy),pickups=orderStops(n);
  return {kg:measures.kg,volume,details:{cargo,pickups,estimate,partiallyDeclared:n.partiallyDeclared===true,quantity:n.quantity,
    lengthM:measures.lengthM,widthM:measures.widthM,heightM:measures.heightM,urgency:'Normal'}};
}

// La ficha y la publicación construyen la misma capacidad y salida de regreso.
async function prepareTrip(env,owner,draft,starts,ends){
  if(typeof draft.vehicleId!=='string'||!Number.isFinite(draft.minimumFee)||draft.minimumFee<0)
    throw Error('Seleccioná tu vehículo e indicá la remuneración mínima.');
  const vehicle=await readOwnedVehicle(env.DB,owner,draft.vehicleId);
  if(!vehicle)throw Error('Registrá y seleccioná un vehículo de tu perfil.');
  const free=offerCapacity(vehicle,draft.loads,draft.kg);
  const {origin,destination}=draft.coordinates;
  const stops=[origin,destination];
  let returnStarts=null;
  if(draft.returnToStart===true){
    returnStarts=argentinaInstant(draft.returnStart);
    if(!(starts<returnStarts&&returnStarts<ends))throw Error('Indicá la salida de regreso dentro del horario del viaje.');
    stops.push(origin);
  }
  const points=stops.map(([lat,lon])=>lon+','+lat).join(';');
  const response=await roadRoute(new Request('https://internal/api/route?points='+encodeURIComponent(points)),env);
  const route=response.ok?(await response.json()).route:null;
  return {volume:free.volumeM3,details:{returnStarts,baseGeometry:route?.geometry?.coordinates??null,baseDistanceM:route?.distance??null,
    vehicle,vehicleId:draft.vehicleId,loads:draft.loads,minimumFee:draft.minimumFee,returnToStart:draft.returnToStart===true}};
}

async function matchingTripOrders(env,trip,offset,frontier,policy,{reserved=[],agreedIncome=0,searchRevision}={}){
  const {owner,starts,ends,origin,destination}=trip;
  // Las sugerencias son de lectura tanto para el borrador como para el aviso
  // publicado. Las cargas confirmadas conservan su asignación de sector.
  const freeKg=trip.kg-reserved.reduce((sum,order)=>sum+order.kg,0);
  const freeVolume=trip.volume-reserved.reduce((sum,order)=>sum+order.volume,0);
  const pageSize=3;
  const eligible=`SELECT n.*,c.volume_m3 AS volume,c.details FROM notices n JOIN notice_capacity c ON c.notice_id=n.id
    WHERE n.kind='pedido' AND n.owner<>? AND max(n.starts,?)<=min(n.ends,?) AND n.kg<=? AND c.volume_m3<=?
      AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=n.id AND p.phase IN ('en curso','cancelado','finalizado'))
      AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.shipment=n.id AND b.state NOT IN
        ('negociación','pendiente de confirmación','rechazado','vencido','cancelado','liberado'))`;
  const filters=[owner,starts,ends,freeKg,freeVolume];
  const {results}=await env.DB.prepare(eligible+' ORDER BY n.starts,n.id LIMIT ? OFFSET ?').bind(...filters,pageSize+1,offset).all();
  const offers=[],verified=[];
  let unverified=0;
  function matchCorridor({details,...record}){
    const order={...JSON.parse(details),...record};
    const same=order.origin===origin&&order.destination===destination;
    const reverse=trip.returnToStart&&order.origin===destination&&order.destination===origin;
    if(same||reverse||orderedCorridor(trip.baseGeometry,order.pickup,order.delivery,discoveryRadiusKm)!==null)return order;
    if(!trip.baseGeometry)unverified++;
    return null;
  }
  for(const record of results.slice(0,pageSize)){
    const order=matchCorridor(record);
    if(!order)continue;
    try{
      const quote=await previewTripQuote(env.DB,env,trip,order,policy);
      offers.push({...quote,id:order.id,origin:order.origin,destination:order.destination,starts:order.starts,kg:order.kg});
      verified.push(order);
    }catch(error){if(!(error instanceof NoFeasibleRoute)&&!(error instanceof IncompatibleOffer))unverified++;}
  }
  const previous=new Map();
  if(verified.length&&frontier.length){
    // El navegador envía referencias, sin precios ni datos de carga. Cada
    // pedido anterior vuelve a pasar los filtros de disponibilidad y corredor.
    const {results:prior}=await env.DB.prepare(eligible+' AND n.id IN (SELECT value FROM json_each(?))')
      .bind(...filters,JSON.stringify([...new Set(frontier.flat())])).all();
    for(const record of prior){
      const order=matchCorridor(record);
      if(order)previous.set(order.id,order);
    }
  }
  const seeds=[[],...frontier.filter(ids=>ids.every(id=>previous.has(id))).map(ids=>ids.map(id=>previous.get(id)))];
  const combinations=[],tried=new Set(),matrices=new Map();
  let combinationUnverified=false,providerUnavailable=false,baselineKm;
  // La página limita nuevas cotizaciones, no el grupo. Así se pueden ampliar
  // combinaciones previas sin enumerar el conjunto potencia de toda la base.
  for(const seed of seeds){
    for(let mask=1;mask<1<<verified.length;mask++){
      const group=[...seed,...verified.filter((order,index)=>mask&(1<<index)&&!seed.some(item=>item.id===order.id))];
      if(group.length<2||group.length===seed.length)continue;
      const ids=group.map(order=>order.id).sort();
      const key=ids.join(',');
      if(tried.has(key))continue;
      tried.add(key);
      if(group.reduce((sum,order)=>sum+order.kg,0)>freeKg||group.reduce((sum,order)=>sum+order.volume,0)>freeVolume)continue;
      if(group.length>draftGroupMax){combinationUnverified=true;continue;}
      // Las asignaciones alternativas evitan descartar un conjunto por haber
      // usado para su primer bulto el único sector donde cabe el siguiente.
      if(!canAssignDraftOrders(trip,group,reserved,policy))continue;
      try{
        const route=await logisticsRoute(trip,[...reserved,...group],env,matrices);
        // En un viaje con carga acordada, el punto de comparación es la
        // ruta comprometida, aunque los pedidos nuevos cambien sus paradas.
        baselineKm??=reserved.length?(await logisticsRoute(trip,reserved,env,matrices)).modifiedMeters/1000:route.originalMeters/1000;
        combinations.push({ids,originalKm:baselineKm,modifiedKm:route.modifiedMeters/1000});
      }catch(error){
        if(error instanceof NoFeasibleRoute)continue;
        combinationUnverified=true;
        if(!(error instanceof RouteSearchLimit)){providerUnavailable=true;break;}
      }
    }
    if(providerUnavailable)break;
  }
  return Response.json({offers,combinations,minimumFee:trip.minimumFee,agreedIncome,searchRevision,combinationUnverified,unverified,nextOffset:results.length>pageSize?offset+pageSize:null},{headers:{'Cache-Control':'no-store'}});
}

const draftGroupMax=32;

function canAssignDraftOrders(trip,orders,loads,policy){
  if(!orders.length)return true;
  const [order,...remaining]=orders;
  for(const {name} of trip.vehicle.compartments){
    // Acotar la elección a un sector conserva TODAS las cargas originales:
    // los sectores cerrados también consumen capacidad global del vehículo.
    const candidate={...trip,loads:trip.loads.map(load=>({...load,available:load.available&&load.name===name}))};
    try{selectCompartment(candidate,order,loads,policy);}catch{continue;}
    if(canAssignDraftOrders(trip,remaining,[...loads,{...order,sector:name}],policy))return true;
  }
  return false;
}

async function draftOffers(request,env,owner){
  if(request.method!=='POST')return invalid('Método no admitido.',405);
  let input;
  try{input=await request.json();}catch{return invalid('El borrador no contiene JSON válido.');}
  const n=input?.draft,tripId=input?.tripId,offset=input?.offset??0,frontier=input?.frontier??[];
  const validId=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
  if(!Number.isSafeInteger(offset)||offset<0||!Array.isArray(frontier)||frontier.length>5||
    frontier.some(group=>!Array.isArray(group)||!group.length||group.length>draftGroupMax||new Set(group).size!==group.length||group.some(id=>!validId(id))))
    return invalid('El grupo de pedidos para comparar no es válido.');
  if(tripId!=null){
    if(n||!validId(tripId))return invalid('Identificá el viaje publicado.');
    await ensureBookings(env.DB);
    const {results:[own]}=await env.DB.prepare(`SELECT n.id FROM notices n JOIN notice_capacity c ON c.notice_id=n.id
      WHERE n.id=? AND n.owner=? AND n.kind='oferta' AND n.starts>?
        AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=n.id AND p.phase NOT IN ('publicado','preparado'))`)
      .bind(tripId,owner,Date.now()).all();
    if(!own)return invalid('Viaje no disponible.',404);
    const trip=await noticeRecord(env.DB,own.id);
    if(!trip.vehicle)return invalid('El viaje necesita una ficha de vehículo.');
    const {results:commitments}=await env.DB.prepare('SELECT shipment,sector,amount,state FROM bookings WHERE trip=? ORDER BY rowid').bind(trip.id).all();
    const reserved=await Promise.all(commitments.filter(row=>activeLoads.includes(row.state))
      .map(async row=>({...await noticeRecord(env.DB,row.shipment),sector:row.sector})));
    const agreedIncome=commitments.filter(row=>activeLoads.includes(row.state)||['entregado','finalizado'].includes(row.state))
      .reduce((sum,row)=>sum+row.amount,0);
    const policy=await currentPolicy(env.DB);
    // Si cambian el viaje, las reservas o las tarifas mientras el chat
    // recorre páginas, tiene que volver a comparar desde el estado nuevo.
    const fingerprint=JSON.stringify([trip.starts,trip.ends,trip.kg,trip.loads,trip.returnStarts,trip.minimumFee,commitments,policy]);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fingerprint));
    const searchRevision=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    return matchingTripOrders(env,trip,offset,frontier,policy,{reserved,agreedIncome,searchRevision});
  }
  if(!['pedido','oferta'].includes(n?.kind)||![n.origin,n.destination].every(v=>typeof v==='string'&&v.trim()&&v.length<=250)||
      !validPoint(n.coordinates?.origin)||!validPoint(n.coordinates?.destination))return invalid('Revisá el origen y el destino del borrador.');
  const starts=argentinaInstant(n.start),ends=argentinaInstant(n.end),now=Date.now();
  if(!Number.isFinite(starts)||!Number.isFinite(ends)||starts>ends||ends<now)return invalid('Revisá la ventana horaria del pedido.');
  await ensureBookings(env.DB);
  const policy=await currentPolicy(env.DB);
  if(n.kind==='oferta'){
    let capacity;
    try{capacity=await prepareTrip(env,owner,n,starts,ends);}catch(error){return invalid(error.message);}
    const trip={...capacity.details,id:crypto.randomUUID(),kind:n.kind,owner,starts,ends,kg:n.kg,volume:capacity.volume,
      origin:town(n.origin),destination:town(n.destination),tripStart:n.coordinates.origin,personalDestination:n.coordinates.destination};
    return matchingTripOrders(env,trip,offset,frontier,policy);
  }
  let capacity;
  try{capacity=orderCapacity(n,policy,true);}catch(error){return invalid(error.message);}
  const order={...capacity.details,kind:'pedido',id:crypto.randomUUID(),owner,starts,ends,kg:capacity.kg,volume:capacity.volume,
    pickup:n.coordinates.origin,delivery:n.coordinates.destination};
  // Una página acota las consultas viales por solicitud. Continuar no vuelve
  // a consultar los viajes de la página anterior y mantiene el borrador local.
  const pageSize=3;
  const {results}=await env.DB.prepare(`SELECT t.*,c.volume_m3 AS volume,c.details FROM notices t JOIN notice_capacity c ON c.notice_id=t.id
    WHERE t.kind='oferta' AND t.owner<>? AND t.starts>? AND max(t.starts,?)<=min(t.ends,?) AND t.kg>=? AND c.volume_m3>=?
      AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=t.id AND p.phase IN ('en curso','cancelado','finalizado'))
    ORDER BY t.starts,t.id LIMIT ? OFFSET ?`).bind(owner,now,starts,ends,order.kg,order.volume,pageSize+1,offset).all();
  const origin=town(n.origin),destination=town(n.destination),offers=[];
  let unverified=0;
  for(const {details,...record} of results.slice(0,pageSize)){
    const trip={...JSON.parse(details),...record};
    if(!trip.vehicle)continue;
    const same=trip.origin===origin&&trip.destination===destination;
    const reverse=trip.returnToStart&&trip.origin===destination&&trip.destination===origin;
    if(!same&&!reverse&&orderedCorridor(trip.baseGeometry,order.pickup,order.delivery,discoveryRadiusKm)===null)continue;
    try{offers.push(await previewTripQuote(env.DB,env,trip,order,policy));}
    catch(error){if(!(error instanceof NoFeasibleRoute)&&!(error instanceof IncompatibleOffer))unverified++;}
  }
  return Response.json({offers,unverified,nextOffset:results.length>pageSize?offset+pageSize:null},{headers:{'Cache-Control':'no-store'}});
}

function chatMatchSummary(matches,scope){
  if(!matches.length)return 'No encontré coincidencias '+scope+' por ahora.';
  const time=new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Argentina/Buenos_Aires'});
  const visible=matches.slice(0,5).map(match=>'• '+match.origin+' → '+match.destination+' · '+match.kg+' kg · '+time.format(match.starts)+' a '+time.format(match.ends));
  return 'Encontré '+matches.length+' coincidencia(s) preliminar(es) '+scope+'.'+
    (matches.length>visible.length?' Te muestro las primeras '+visible.length+'.':'')+'\n'+visible.join('\n');
}

// Antes de tener puntos y vehículo confirmados, solo se puede cruzar el sentido
// y la ventana. El motor completo verifica corredor, carga, ruta y cotización
// cuando existe un aviso publicable. Esta consulta nunca escribe avisos.
async function searchConversationRoute(env,owner,query){
  const {kind,origin,destination,roundTrip}=query;
  if(!['pedido','oferta'].includes(kind)||![origin,destination].every(value=>typeof value==='string'&&value.trim()&&value.length<=250))
    return '¿Desde dónde y hasta dónde querés que busque?';
  const starts=argentinaInstant(query.start),ends=argentinaInstant(query.end),now=Date.now();
  if(!Number.isFinite(starts)||!Number.isFinite(ends)||starts>ends||ends<now)
    return '¿Para qué fecha y entre qué horarios querés que busque?';
  await ensureBookings(env.DB);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS notice_phases(id TEXT PRIMARY KEY,phase TEXT NOT NULL)').bind().run();
  const from=town(origin),to=town(destination);
  const {results}=await env.DB.prepare(`SELECT n.origin,n.destination,n.kg,n.starts,n.ends,count(*) OVER () AS total
    FROM notices n WHERE n.kind=? AND n.owner<>? AND max(n.starts,?,?)<=min(n.ends,?)
    AND ((n.origin=? AND n.destination=?) OR (?=1 AND n.origin=? AND n.destination=?))
    AND (n.kind='pedido' OR n.starts>?)
    AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=n.id AND p.phase IN ('en curso','cancelado','finalizado'))
    AND NOT EXISTS(SELECT 1 FROM bookings b WHERE n.kind='pedido' AND b.shipment=n.id
      AND b.state NOT IN ('negociación','pendiente de confirmación','rechazado','vencido','cancelado','liberado'))
    ORDER BY n.starts,n.id LIMIT 5`).bind(kind==='oferta'?'pedido':'oferta',owner,starts,now,ends,from,to,kind==='oferta'&&roundTrip===true?1:0,to,from,now).all();
  const scope='por localidad y horario';
  const result=chatMatchSummary(results,scope);
  const total=results[0]?.total??0;
  const summary=total>results.length?'Hay '+total+' en total. '+result:result;
  return summary+' Con los puntos exactos puedo verificar desvíos y compatibilidad.';
}

export async function notices(request,env,previewOnly=false){
  const owner=request.headers.get('X-Notebook');
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(owner||''))return invalid('Falta el identificador privado de este navegador.');
  if(!env.DB)return invalid('La base de avisos todavía no está disponible.',503);
  // Keep exact locations private and compatible with notices created before GPS support.
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS notice_places(id TEXT PRIMARY KEY, owner TEXT, places TEXT)').bind().run();
  // El alias solo identifica al participante en la demo. La credencial privada
  // sigue autorizando el acceso, incluso cuando dos personas usan el mismo nombre.
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS browser_profiles(owner TEXT PRIMARY KEY, alias TEXT NOT NULL)').bind().run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS logistics_declarations(notice_id TEXT PRIMARY KEY, declared_at INTEGER NOT NULL)').bind().run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS notice_capacity(notice_id TEXT PRIMARY KEY, volume_m3 REAL NOT NULL, details TEXT NOT NULL)').bind().run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS vehicles(owner TEXT NOT NULL,id TEXT NOT NULL,profile TEXT NOT NULL,PRIMARY KEY(owner,id))').bind().run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS notice_phases(id TEXT PRIMARY KEY,phase TEXT NOT NULL)').bind().run();
  if(previewOnly)return draftOffers(request,env,owner);
  if(request.method==='POST'){
    let n;
    try { n=await request.json(); } catch { return invalid('El aviso no contiene JSON válido.'); }
    if(!n || typeof n!=='object')return invalid('Aviso inválido.');
    const alias=typeof n.alias==='string'?n.alias.trim():'';
    if(!alias || alias.length>60 || /[\u0000-\u001f]/.test(alias))return invalid('Indicá tu nombre o alias (hasta 60 caracteres).');
    if(n.logisticsConfirmed!==true)return invalid('Confirmá las condiciones del traslado antes de publicar.');
    if(!['oferta','pedido'].includes(n.kind)||![n.origin,n.destination,n.detail].every(v=>typeof v==='string'&&v.trim()&&v.length<=250)||!Number.isFinite(n.kg)||n.kg<=0||n.kg>100000)return invalid('Revisá tipo, localidades, descripción y kilos.');
    if(n.endpoints!==undefined&&(!Array.isArray(n.endpoints)||n.endpoints.length!==2||n.endpoints.some(v=>typeof v!=='string'||!v.trim()||v.length>200)))return invalid('Revisá origen y destino.');
    const starts=argentinaInstant(n.start),ends=argentinaInstant(n.end);
    if(!Number.isFinite(starts)||!Number.isFinite(ends))return invalid('Revisá la fecha y hora de inicio y fin.');
    if(starts>ends||ends<Date.now())return invalid('Revisá el intervalo de fechas y horas de Argentina.');
    if(!/^[a-f0-9-]{36}$/.test(n.id||''))return invalid('Identificador inválido.');
    // Retries of the same confirmed preview cannot create duplicate notices.
    // D1 y el adaptador SQLite confirman juntos aviso, titular, condiciones y lugares.
    // Un reintento conserva la declaración original y nunca reclama un aviso ajeno.
    const existing=await env.DB.prepare('SELECT owner FROM notices WHERE id=?').bind(n.id).all();
    if(existing.results.length && existing.results[0].owner!==owner)return invalid('Identificador en uso.',409);
    const coordinates=n.coordinates;
    if(!existing.results.length&&(!validPoint(coordinates?.origin)||!validPoint(coordinates?.destination)))return invalid('Marcá el origen y el destino en el mapa.');
    const context={};
    if(n.context!=null){
      if(typeof n.context!=='object'||Array.isArray(n.context))return invalid('Revisá los datos de jurisdicción y disponibilidad.');
      const allowed=['originJurisdiction','destinationJurisdiction','flexibility',...(n.kind==='pedido'?['requestType','product','availability']:[])];
      for(const [key,value] of Object.entries(n.context)){
        if(!allowed.includes(key)||typeof value!=='string'||!value.trim()||value.length>200)return invalid('Revisá los datos del viaje o del producto.');
        context[key]=value.trim();
      }
    }
    let neighborHome=null;
    if(n.homeReference!=null || coordinates?.home!=null){
      if(n.kind!=='pedido'||!validPoint(coordinates?.home)||typeof n.homeReference!=='string'||n.homeReference.length>200)return invalid('Revisá la ubicación privada del vecino.');
      neighborHome={point:coordinates.home,reference:n.homeReference.trim()};
    }
    await ensureBookings(env.DB);
    let capacity;
    let reservedKg=n.kg;
    if(!existing.results.length){
      if(n.kind==='oferta'){
        try{capacity=await prepareTrip(env,owner,n,starts,ends);}catch(error){return invalid(error.message);}
      }else{
        try{capacity=orderCapacity(n,await currentPolicy(env.DB),n.estimateConfirmed===true);}catch(error){return invalid(error.message);}
        reservedKg=capacity.kg;
        capacity.details.neighborHome=neighborHome;
      }
    }
    if(capacity)capacity.details.context=context;
    const writes=[
      env.DB.prepare('INSERT INTO notices VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(n.id,owner,n.kind,town(n.origin),town(n.destination),starts,ends,reservedKg,n.detail),
      env.DB.prepare('INSERT OR IGNORE INTO logistics_declarations SELECT id,? FROM notices WHERE id=? AND owner=?').bind(Date.now(),n.id,owner),
      env.DB.prepare('INSERT INTO browser_profiles(owner,alias) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET alias=excluded.alias').bind(owner,alias)
    ];
    if(capacity)writes.push(env.DB.prepare('INSERT OR IGNORE INTO notice_capacity SELECT id,?,? FROM notices WHERE id=? AND owner=?').bind(capacity.volume,JSON.stringify(n.kind==='oferta'?{...capacity.details,tripStart:coordinates.origin,personalDestination:coordinates.destination}:{...capacity.details,pickup:coordinates.origin,delivery:coordinates.destination}),n.id,owner));
    if(n.endpoints)writes.push(env.DB.prepare('INSERT OR IGNORE INTO notice_places SELECT id,owner,? FROM notices WHERE id=? AND owner=?').bind(JSON.stringify(n.endpoints),n.id,owner));
    await env.DB.batch(writes);
  }else if(request.method!=='GET')return invalid('Método no admitido.',405);
  const mine=await env.DB.prepare("SELECT n.id,n.kind,n.origin,n.destination,n.detail,n.starts,n.ends,COALESCE((SELECT phase FROM notice_phases WHERE id=n.id),'publicado') AS phase,p.places,c.details AS ownDetails,json_extract(c.details,'$.returnToStart') AS roundTrip FROM notices n LEFT JOIN notice_capacity c ON c.notice_id=n.id LEFT JOIN notice_places p ON p.id=n.id AND p.owner=n.owner WHERE n.owner=? ORDER BY n.rowid DESC").bind(owner).all();
  // Opposite roles, direction, overlapping time windows, and enough weight capacity.
  // This is a shortlist; package dimensions and exact stop timing still need validation.
  await ensureBookings(env.DB);
  const now=Date.now();
  await expireBookings(env.DB,now);
  // Group the committed loads once per matching trip. The same compartment
  // check is run again at selection and confirmation against live reservations.
  const reservations=await env.DB.prepare(`SELECT b.trip,b.shipment,b.state,b.sector,n.kg,c.volume_m3 AS volume
    FROM bookings b JOIN notices t ON t.id=b.trip JOIN notices n ON n.id=b.shipment JOIN notice_capacity c ON c.notice_id=n.id
    WHERE t.owner=? OR n.owner=? OR EXISTS(SELECT 1 FROM notices a WHERE a.owner=? AND a.kind='pedido'
      AND a.starts<=t.ends AND a.ends>=t.starts)`).bind(owner,owner,owner).all();
  const byTrip=new Map(),byShipment=new Map();
  for(const b of reservations.results){
    if(['rechazado','cancelado','vencido','liberado'].includes(b.state))continue;
    byShipment.set(b.shipment,b.state);
    if(!byTrip.has(b.trip))byTrip.set(b.trip,[]);
    byTrip.get(b.trip).push(b);
  }
  const matches=await env.DB.prepare(`SELECT a.id AS mine,b.id,b.kind,b.origin,b.destination,b.kg,b.starts,b.ends,profile.alias, a.kind AS ownKind,a.kg AS ownKg,ca.volume_m3 AS ownVolume,cb.volume_m3 AS otherVolume,ca.details AS ownData,cb.details AS otherData,
      (a.origin=b.origin AND a.destination=b.destination) AS sameDirection,(a.origin=b.destination AND a.destination=b.origin) AS reverseDirection
    FROM notices a JOIN notices b ON a.kind<>b.kind AND a.owner<>b.owner
    AND max(a.starts,b.starts,?)<=min(a.ends,b.ends)
    AND (CASE WHEN a.kind='oferta' THEN a.starts ELSE b.starts END)>?
    AND ((a.kind='oferta' AND a.kg>=b.kg) OR (a.kind='pedido' AND a.kg<=b.kg))
    LEFT JOIN browser_profiles profile ON profile.owner=b.owner
    LEFT JOIN notice_capacity ca ON ca.notice_id=a.id LEFT JOIN notice_capacity cb ON cb.notice_id=b.id
    WHERE (ca.volume_m3 IS NULL OR cb.volume_m3 IS NULL OR
      (a.kind='oferta' AND ca.volume_m3>=cb.volume_m3) OR (a.kind='pedido' AND cb.volume_m3>=ca.volume_m3))
    AND NOT EXISTS(SELECT 1 FROM notice_phases WHERE id IN (a.id,b.id) AND phase IN ('cancelado','finalizado','en curso'))
    AND NOT EXISTS(SELECT 1 FROM bookings WHERE shipment=CASE WHEN a.kind='pedido' THEN a.id ELSE b.id END
      AND state NOT IN ('rechazado','vencido','cancelado','liberado') AND (trip=CASE WHEN a.kind='oferta' THEN a.id ELSE b.id END OR state NOT IN ('negociación','pendiente de confirmación')))
    AND NOT EXISTS(SELECT 1 FROM bookings WHERE shipment=CASE WHEN a.kind='pedido' THEN a.id ELSE b.id END
      AND trip=CASE WHEN a.kind='oferta' THEN a.id ELSE b.id END AND state='rechazado' AND event<>'Asignado a otro viajante')
    AND a.owner=? ORDER BY b.starts`).bind(now,now,owner).all();
  const policy=await currentPolicy(env.DB),radius=discoveryRadiusKm;
  const official=new Map(policy.jurisdictions.map(label=>[town(label),label]));
  function jurisdiction(label){
    if(!label)return null;
    // El catálogo unifica la escritura. Una jurisdicción ausente del catálogo
    // también puede coincidir, incluso entre localidades de provincias distintas.
    return town(official.get(town(label))??label);
  }
  const shortlist=[];
  for(const {ownKind,ownKg,ownVolume,otherVolume,ownData,otherData,sameDirection,reverseDirection,...match} of matches.results){
    const trip=JSON.parse(ownKind==='oferta'?ownData:otherData);
    const order=JSON.parse(ownKind==='pedido'?ownData:otherData);
    const ownTrip=ownKind==='oferta';
    if(trip?.vehicle && order?.quantity){
      const loads=(byTrip.get(ownTrip?match.mine:match.id)??[]).filter(row=>activeLoads.includes(row.state));
      try{selectCompartment({...trip,kg:ownTrip?ownKg:match.kg,volume:ownTrip?ownVolume:otherVolume},
        {...order,kg:ownTrip?match.kg:ownKg,volume:ownTrip?otherVolume:ownVolume},loads,policy);}catch{continue;}
    }
    const clearance=orderedCorridor(trip?.baseGeometry,order?.pickup,order?.delivery,radius);
    if(clearance!==null||sameDirection||(reverseDirection&&trip?.returnToStart)){
      const keys=['originJurisdiction','destinationJurisdiction'];
      function agreements(reverse){
        return keys.filter((key,i)=>{
          const local=jurisdiction(order?.context?.[key]);
          return local&&local===jurisdiction(trip?.context?.[keys[reverse?1-i:i]]);
        }).length;
      }
      const jurisdictionMatches=Math.max(agreements(false),trip?.returnToStart?agreements(true):0);
      shortlist.push({...match,corridorKm:clearance,jurisdictionMatches});
    }
  }
  // Prioridad de corredor comprobada, luego ventana más próxima. Descartar
  // todos los datos privados antes de enviar la lista al navegador del vecino.
  // Una misma coincidencia alcanza a ambos titulares. Consultar desde otro
  // navegador o reintentar una publicación no debe duplicar el aviso interno.
  const discoveries=shortlist.map(m=>m.kind==='pedido'?[m.mine,m.id]:[m.id,m.mine]);
  if(discoveries.length)await env.DB.prepare(`INSERT OR IGNORE INTO match_events(trip,shipment,at)
    SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),? FROM json_each(?)`).bind(Date.now(),JSON.stringify(discoveries)).run();
  shortlist.sort((a,b)=>b.jurisdictionMatches-a.jurisdictionMatches||(a.corridorKm??Infinity)-(b.corridorKm??Infinity)||a.starts-b.starts);
  const withMatch=new Set(shortlist.map(m=>m.mine));
  // La fase editable del aviso y la situación derivada de sus solicitudes
  // tienen vidas distintas. Sólo la primera autoriza acciones de gestión.
  function displayState(notice){
    if(notice.phase!=='publicado')return notice.phase;
    if(notice.kind==='pedido')return byShipment.get(notice.id)??(withMatch.has(notice.id)?'ofertas disponibles':'buscando coincidencias');
    const bookings=byTrip.get(notice.id)??[];
    if(bookings.some(b=>['negociación','pendiente de confirmación'].includes(b.state)))return 'solicitudes pendientes';
    if(bookings.some(b=>activeLoads.includes(b.state)))return 'confirmado con pedidos';
    return 'buscando pedidos';
  }
  const ownFleet=await env.DB.prepare('SELECT id,profile FROM vehicles WHERE owner=? ORDER BY rowid').bind(owner).all();
  return Response.json({vehicles:ownFleet.results.map(row=>({id:row.id,vehicle:JSON.parse(row.profile)})),mine:mine.results.map(({places,ownDetails,...notice})=>{
    const logistics=JSON.parse(ownDetails);
    const legacyCargo=notice.kind==='pedido'&&logistics&&!logistics.cargo?{categories:cargoClasses,conditions:cargoConditions}:null;
    return {...notice,legacyCargo,neighborHome:logistics?.neighborHome??null,context:logistics?.context??{},displayState:displayState(notice),corridorRadiusKm:radius,endpoints:places?JSON.parse(places):null,geometry:logistics?.baseGeometry??null,returnStarts:logistics?.returnStarts??null,
      points:notice.kind==='oferta'?[logistics?.tripStart,logistics?.personalDestination]:[logistics?.pickup,logistics?.delivery]};
  }),matches:shortlist},{headers:{'Cache-Control':'no-store'}});
}
