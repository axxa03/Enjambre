import {ensureBookings,activeLoads} from './bookings.mjs';
import {roadRoute} from './routes.mjs';
import {communityBounds,communityDistance,communityGeometry} from './community-geometry.mjs';

const communityCategories={camino:['Inundación','Barro','Pozos','Huellones','Desmoronamiento','Camino cortado','Dificultad para vehículos pesados','Transitable con precaución'],infraestructura:['Puente dañado','Alcantarilla tapada','Puente inundado','Obra','Mantenimiento','Acceso cerrado','Infraestructura dañada'],circulacion:['Accidente','Vehículo encajado','Maquinaria trabajando','Vehículo detenido','Paso restringido','Circulación interrumpida'],clima:['Tormenta fuerte','Granizo','Viento intenso','Inundación por lluvias','Niebla','Baja visibilidad','Otra condición ambiental'],otros:['Otro']};
const communityHours={camino:48,infraestructura:168,circulacion:6,clima:12,otros:24};
const communityActions=['Sigue ocurriendo','Empeoró','Mejoró','Ya está transitable','Está solucionado','No encontré el problema','Información incorrecta'];
const communitySeverities=['Informativo','Precaución','Camino cortado'];
const communityUuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const communityReply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const communityText=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.trim().length<=max?v.trim():null;
const communityNormalize=v=>v.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
const communityRows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
const communityRun=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const communityHour=3600000;

const communitySchemas=new WeakSet();
async function communitySchema(db){
  if(communitySchemas.has(db))return;
  // D1 y el servidor local comparten este esquema. El ámbito separa también
  // lecturas, historiales y destinatarios de los ejercicios de Armstrong.
  const sql=[
    'CREATE TABLE IF NOT EXISTS community_reports(scope TEXT,id TEXT,actor TEXT,data TEXT,at INTEGER,expires INTEGER,south REAL,west REAL,north REAL,east REAL,province TEXT,locality TEXT,PRIMARY KEY(scope,id))',
    'CREATE INDEX IF NOT EXISTS community_geo ON community_reports(scope,south,north,west,east)',
    'CREATE INDEX IF NOT EXISTS community_region ON community_reports(scope,province,locality,at DESC)',
    'CREATE TABLE IF NOT EXISTS community_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,scope TEXT,id TEXT,event TEXT,actor TEXT,kind TEXT,at INTEGER,expires INTEGER,data TEXT,UNIQUE(scope,id,event))',
    'CREATE INDEX IF NOT EXISTS community_timeline ON community_events(scope,id,seq)',
    'CREATE TABLE IF NOT EXISTS community_follows(scope TEXT,actor TEXT,key TEXT,data TEXT,PRIMARY KEY(scope,actor,key))',
    'CREATE TABLE IF NOT EXISTS community_policy(scope TEXT PRIMARY KEY,data TEXT)',
    'CREATE TABLE IF NOT EXISTS community_route_cache(trip TEXT,points TEXT,path TEXT,at INTEGER,PRIMARY KEY(trip,points))'
  ];
  // SQLite prepara el índice después de crear la tabla. Compartí solo el
  // resultado completo, porque D1 puede cancelar el trabajo de otra solicitud.
  for(const statement of sql)await communityRun(db,statement);
  communitySchemas.add(db);
}
async function communityActor(scope,owner){
  // X-Notebook se trata como una credencial privada. Se guarda un alias
  // estable por ámbito y nunca se entrega el token que autoriza operaciones.
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('community:'+scope+':'+owner.toLowerCase()));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
function communityPhoto(v){
  if(v==null||v==='')return null;
  // Aceptar únicamente formatos raster. El cliente recodifica para quitar
  // metadatos GPS y reducir el tamaño antes de enviar el adjunto.
  if(typeof v!=='string'||v.length>230000||!/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(v))throw new CommunityValidation('Adjuntá una imagen JPEG, PNG o WebP de hasta 170 KB.');
  return v;
}
function communityDuration(policy,category,severity,estimated,subtype){
  const hours=policy.hours[category]??communityHours[category]??24;
  const bySeverity=policy.overrides[category+'|'+severity];
  const defaults=category==='infraestructura'&&subtype==='Puente dañado'?hours*2:category==='circulacion'&&subtype==='Vehículo detenido'?hours/2:hours;
  return communityHour*(estimated??bySeverity??defaults*({'Informativo':1,'Precaución':1,'Camino cortado':1.5}[severity]));
}
function communityView(row,events,now){
  const data=JSON.parse(row.data);
  const latest=new Map();
  let expires=row.expires,hidden=false,verified=null,updated=row.at;
  for(const event of events){
    const detail=JSON.parse(event.data);
    updated=Math.max(updated,event.at);
    if(event.expires!=null)expires=event.expires;
    if(event.kind==='moderar'){
      Object.assign(data,detail.correction);
      hidden=detail.hidden??hidden;
      if(Object.hasOwn(detail,'source'))verified=detail.source||null;
    }else latest.set(event.actor,event.kind);
  }
  const active=communityActions.slice(0,3);
  const ended=communityActions.slice(3,5);
  const contradictory=communityActions.slice(5);
  const otherUsers=[...latest].filter(([actor])=>actor!==row.actor).map(([,kind])=>kind);
  const author=latest.get(row.actor);
  const signs=[...latest.values()];
  // Una resolución aislada de un tercero queda en revisión. Sólo cuenta
  // el último testimonio de cada participante, con todo lo anterior en el historial.
  const closures=otherUsers.filter(kind=>ended.includes(kind)).length;
  const conflict=signs.some(kind=>contradictory.includes(kind))||
    signs.some(kind=>ended.includes(kind))&&signs.some(kind=>active.includes(kind))||author==null&&closures===1;
  const solved=!conflict&&(ended.includes(author)||closures>=2);
  const corroborated=!conflict&&otherUsers.some(kind=>active.includes(kind));
  const status=solved?'Solucionado':expires<=now?'Vencido':conflict?'En revisión':corroborated?'Corroborado por la comunidad':signs.length?'Actualizado':'Reportado';
  const counts=Object.fromEntries(communityActions.map(kind=>[kind,signs.filter(value=>value===kind).length]));
  const confidence=conflict?'Sin información suficiente':verified?'Verificado por fuente externa':corroborated?'Corroborado por la comunidad':'Reportado por un usuario';
  const {photo,...fields}=data;
  return {...fields,id:row.id,at:row.at,updated,expires,hidden,status,counts,confidence,verified,hasPhoto:!!photo,simulated:row.scope==='armstrong'};
}
async function communityViews(db,scope,rows,now){
  if(!rows.length)return [];
  const events=await communityRows(db,'SELECT * FROM community_events WHERE scope=? AND id IN (SELECT value FROM json_each(?)) ORDER BY seq',scope,JSON.stringify(rows.map(row=>row.id)));
  const timeline=new Map();
  for(const event of events){
    if(!timeline.has(event.id))timeline.set(event.id,[]);
    timeline.get(event.id).push(event);
  }
  return rows.map(row=>communityView(row,timeline.get(row.id)??[],now));
}
const communityActive=view=>!view.hidden&&!['Vencido','Solucionado'].includes(view.status);

class CommunityValidation extends Error {}
function communityReport(input,policy,now){
  const description=communityText(input.description,1000),reference=communityText(input.reference,300);
  const locality=communityText(input.locality,100),province=communityText(input.province,100);
  const geometry=communityGeometry(input.geometry);
  const {category,subtype,severity,observed,ongoing,estimated}=input;
  if(input.confirmed!==true)throw new CommunityValidation('Revisá y confirmá explícitamente el aviso.');
  if(!description||!reference||!locality||!province||!geometry)throw new CommunityValidation('Indicá descripción, referencia, localidad, provincia y geometría válida.');
  if(!Object.hasOwn(policy.categories,category)||!policy.categories[category].includes(subtype)||!communitySeverities.includes(severity))throw new CommunityValidation('Revisá categoría, tipo y gravedad.');
  if(!Number.isSafeInteger(observed)||observed<=0||observed>now+5*60000||typeof ongoing!=='boolean')throw new CommunityValidation('Indicá cuándo observaste la situación y si sigue ocurriendo.');
  if(estimated!=null&&(!Number.isFinite(estimated)||estimated<1||estimated>2160))throw new CommunityValidation('La duración estimada debe estar entre 1 y 2160 horas.');
  const data={description,reference,locality,province,geometry,category,subtype,severity,observed,ongoing,estimated:estimated??null,photo:communityPhoto(input.photo),
    jurisdiction:communityText(input.jurisdiction,100),region:communityText(input.region,100)};
  const duration=communityDuration(policy,category,severity,estimated,subtype);
  return {data,expires:ongoing?Math.min(observed,now)+duration:now};
}

async function* communitySpatialViews(db,scope,[south,west,north,east],now){
  // El rectángulo indexado es un preseleccionador. Paginamos con (fecha, id)
  // para que los falsos positivos recientes no oculten cruces más antiguos.
  let cursor=[];
  while(true){
    const rows=await communityRows(db,`SELECT * FROM community_reports
      WHERE scope=? AND south<=? AND north>=? AND west<=? AND east>=?
      AND (expires>? OR EXISTS(SELECT 1 FROM community_events e WHERE e.scope=? AND e.id=community_reports.id AND e.expires>?))
      ${cursor.length?'AND (at,id)<(?,?)':''} ORDER BY at DESC,id DESC LIMIT 100`,
      scope,north,south,east,west,now,scope,now,...cursor);
    yield* await communityViews(db,scope,rows,now);
    if(rows.length<100)return;
    cursor=[rows.at(-1).at,rows.at(-1).id];
  }
}

async function communityCandidates(db,scope,geometry,now){
  const [south,west,north,east]=communityBounds(geometry);
  const margin=.006;
  const views=[];
  for await(const view of communitySpatialViews(db,scope,[south-margin,west-margin,north+margin,east+margin],now))views.push(view);
  return views;
}

function communityDuplicates(views,data){
  return views.filter(view=>communityActive(view)&&view.category===data.category&&view.subtype===data.subtype&&
    Math.abs(view.observed-data.observed)<=48*communityHour&&communityDistance(view.geometry,data.geometry)<=.35)
    .map(({id,subtype,status,observed})=>({id,subtype,status,observed}));
}
// La consulta abierta ubica el incidente a escala de zona. Las fotos,
// indicaciones de acceso y coordenadas originales quedan en el perfil autorizado.
function communityPublicView(view){
  const {description,reference,geometry,hasPhoto,verified,...publicFields}=view;
  const [south,west,north,east]=communityBounds(geometry);
  const coordinate=(a,b)=>Math.round((a+b)*50)/100;
  return {...publicFields,description:view.subtype,reference:'Ubicación aproximada',
    geometry:{type:'Point',coordinates:[coordinate(west,east),coordinate(south,north)]},hasPhoto:false,verified:null};
}
async function communityDetail(db,scope,row,now,admin,actor,authorized=false){
  const events=await communityRows(db,'SELECT * FROM community_events WHERE scope=? AND id=? ORDER BY seq',scope,row.id);
  const view=communityView(row,events,now);
  if(view.hidden&&!admin)return communityReply({error:'Aviso no disponible.'},404);
  const exact=admin||row.actor===actor||authorized;
  const history=events.filter(e=>e.kind!=='moderar'||admin).map(({actor,at,kind,data})=>({actor:actor.slice(0,16),at,kind,...JSON.parse(data)}));
  if(!exact)return communityReply({...communityPublicView(view),history:history.map(({kind,at})=>({kind,at}))});
  return communityReply({...view,reporter:row.actor.slice(0,16),photo:JSON.parse(row.data).photo,history});
}

async function communityConfirmedPath(db,env,row){
  const plan=JSON.parse(row.plan);
  const stored=plan?.geometry?.coordinates??plan?.geometry;
  if(Array.isArray(stored)&&stored.length>1)return stored;
  if(!plan?.stops||plan.stops.length<2)return null;
  const points=plan.stops.map(({point:[lat,lon]})=>lon+','+lat).join(';');
  // El plan de reserva conserva paradas privadas. Sólo la geometría que
  // devuelve el proveedor vial se usa para detectar el corredor afectado.
  const [cache]=await communityRows(db,'SELECT path FROM community_route_cache WHERE trip=? AND points=? AND at>=?',row.trip,points,Date.now()-24*communityHour);
  if(cache)return JSON.parse(cache.path);
  const result=await roadRoute(new Request('https://internal/api/route?points='+encodeURIComponent(points)),env);
  if(!result.ok)return null;
  const path=(await result.json()).route.geometry.coordinates;
  await communityRun(db,'INSERT INTO community_route_cache VALUES(?,?,?,?) ON CONFLICT(trip,points) DO UPDATE SET path=excluded.path,at=excluded.at',row.trip,points,JSON.stringify(path),Date.now());
  return path;
}
async function communityNotifications(db,env,scope,actor,owner,now){
  const follows=await communityRows(db,'SELECT data FROM community_follows WHERE scope=? AND actor=?',scope,actor);
  const targets=follows.map(row=>JSON.parse(row.data));
  if(scope==='armstrong'){
    targets.push({geometry:{type:'LineString',coordinates:[[-61.89,-32.78],[-61.79,-32.78]]},radius:1,reason:'El recorrido confirmado ficticio cruza la zona.',confirmedTrip:true});
  }else{
    const tables=await communityRows(db,"SELECT name FROM sqlite_master WHERE name='notice_capacity'");
    if(tables.length){
      await ensureBookings(db);
      const operations=await communityRows(db,`SELECT n.id,n.kind,n.starts,n.ends,c.details FROM notices n JOIN notice_capacity c ON c.notice_id=n.id
        WHERE n.owner=? AND n.ends>=? AND NOT EXISTS(SELECT 1 FROM notice_phases p WHERE p.id=n.id AND p.phase IN ('cancelado','finalizado'))`,owner,now);
      const bookings=await communityRows(db,`SELECT b.trip,b.shipment,b.driver,b.neighbor,b.plan,n.starts,n.ends FROM bookings b JOIN notices n ON n.id=b.trip
        WHERE (b.driver=? OR b.neighbor=?) AND n.ends>=? AND b.state IN (${activeLoads.map(()=>'?').join(',')})`,owner,owner,now,...activeLoads);
      for(const row of operations){
        const details=JSON.parse(row.details);
        const path=row.kind==='oferta'?details.baseGeometry:null;
        if(path?.length>1)targets.push({geometry:{type:'LineString',coordinates:path},radius:1,starts:row.starts,ends:row.ends,reason:'Puede afectar un viaje que publicaste.',operation:row.id});
        if(row.kind==='pedido')for(const point of [details.pickup,details.delivery]){
          if(point)targets.push({geometry:{type:'Point',coordinates:[point[1],point[0]]},radius:2,starts:row.starts,ends:row.ends,reason:'Está cerca de un retiro o entrega pendiente.',operation:row.id});
        }
      }
      for(const row of bookings){
        const path=await communityConfirmedPath(db,env,row);
        // El mismo corredor afecta la ficha del viaje para quien conduce y
        // la ficha del pedido para quien espera la entrega.
        const operation=row.driver===owner?row.trip:row.shipment;
        if(path?.length>1)targets.push({geometry:{type:'LineString',coordinates:path},radius:1,starts:row.starts,ends:row.ends,reason:'Puede afectar un viaje confirmado en el que participás.',operation,confirmedTrip:true});
      }
    }
  }
  const notifications=new Map();
  // Bandeja bajo demanda: buscar por los corredores y zonas del solicitante
  // evita recorrer todos los perfiles cuando se publica un reporte.
  for(const target of targets){
    const [south,west,north,east]=communityBounds(target.geometry);
    const lat=target.radius/110,lon=lat/Math.max(.15,Math.cos((north+south)*Math.PI/360));
    for await(const view of communitySpatialViews(db,scope,[south-lat,west-lon,north+lat,east+lon],now)){
      const distanceKm=communityDistance(target.geometry,view.geometry);
      if(!communityActive(view)||view.expires<(target.starts??now)||view.observed>(target.ends??Infinity)||
        (target.operation&&view.severity==='Informativo')||distanceKm>target.radius)continue;
      if(!notifications.has(view.id))notifications.set(view.id,{alert:view,reasons:[],confirmedTrip:false,operations:[],distanceKm:null});
      const item=notifications.get(view.id);
      if(!item.reasons.includes(target.reason))item.reasons.push(target.reason);
      if(target.operation&&!item.operations.includes(target.operation))item.operations.push(target.operation);
      if(target.operation||target.confirmedTrip)item.distanceKm=Math.round(Math.min(item.distanceKm??Infinity,distanceKm)*10)/10;
      if(!item.operations.length&&scope!=='armstrong')item.alert=communityPublicView(view);
      else item.alert=view;
      item.confirmedTrip||=target.confirmedTrip===true;
    }
  }
  // Un aporte nuevo se muestra también al autor aunque no tenga traslados.
  if(actor&&scope==='real'){
    const authored=await communityRows(db,`SELECT r.* FROM community_reports r
      WHERE r.scope=? AND r.actor=? AND EXISTS(SELECT 1 FROM community_events e
        WHERE e.scope=r.scope AND e.id=r.id AND e.actor<>? AND e.at>?)
      ORDER BY r.at DESC LIMIT 50`,scope,actor,actor,now-7*24*communityHour);
    for(const view of await communityViews(db,scope,authored,now)){
      if(view.hidden)continue;
      if(!notifications.has(view.id))notifications.set(view.id,{alert:view,reasons:[],confirmedTrip:false,operations:[],distanceKm:null});
      const item=notifications.get(view.id);
      item.alert=view;
      item.reasons.push('Hubo aportes recientes a tu reporte.');
    }
  }
  return [...notifications.values()].sort((a,b)=>b.alert.updated-a.alert.updated);
}

export async function communityApi(request,env){
  const url=new URL(request.url),scope=url.searchParams.get('scope')??'real';
  if(!['real','armstrong'].includes(scope))return communityReply({error:'Ámbito inválido.'},400);
  const db=env.DB;
  if(!db)return communityReply({error:'Base comunitaria no disponible.'},503);
  const mode=url.searchParams.get('mode')??'list';
  const admin=!!env.LOGISTICS_ADMIN_TOKEN&&request.headers.get('Authorization')==='Bearer '+env.LOGISTICS_ADMIN_TOKEN;
  if(mode==='admin'&&!admin)return communityReply({error:'Se requiere acceso administrativo.'},403);
  const owner=request.headers.get('X-Notebook')??'';
  if((request.method!=='GET'&&!admin||['notifications','follows','context'].includes(mode))&&!communityUuid.test(owner))return communityReply({error:'Falta la credencial de navegador.'},401);
  const actor=communityUuid.test(owner)?await communityActor(scope,owner):null;
  const now=Date.now();
  await communitySchema(db);
  const stored=(await communityRows(db,'SELECT data FROM community_policy WHERE scope=?',scope))[0];
  const policy=stored?JSON.parse(stored.data):{categories:communityCategories,hours:communityHours,overrides:{}};
  const id=url.searchParams.get('id');
  const row=id?(await communityRows(db,'SELECT * FROM community_reports WHERE scope=? AND id=?',scope,id))[0]:null;
  if(request.method==='GET'){
    if(mode==='context'){
      const own=await communityRows(db,'SELECT * FROM community_reports WHERE scope=? AND actor=? ORDER BY at DESC LIMIT 100',scope,actor);
      const notifications=await communityNotifications(db,env,scope,actor,owner,now);
      const mine=(await communityViews(db,scope,own,now)).filter(view=>!view.hidden);
      const alerts=new Map(mine.map(view=>[view.id,view]));
      // El autor conserva su ficha completa aunque también siga esa zona.
      for(const {alert} of notifications)if(!alerts.has(alert.id))alerts.set(alert.id,alert);
      return communityReply({alerts:[...alerts.values()],policy,nextOffset:null});
    }
    if(mode==='notifications')return communityReply({notifications:await communityNotifications(db,env,scope,actor,owner,now)});
    if(mode==='follows')return communityReply({follows:(await communityRows(db,'SELECT key,data FROM community_follows WHERE scope=? AND actor=?',scope,actor)).map(({key,data})=>({key,...JSON.parse(data)}))});
    if(id){
      if(!row)return communityReply({error:'Aviso no disponible.'},404);
      const authorized=actor&&row.actor!==actor&&mode!=='admin'&&
        (await communityNotifications(db,env,scope,actor,owner,now)).some(item=>item.alert.id===id&&item.operations.length);
      return communityDetail(db,scope,row,now,mode==='admin',actor,authorized);
    }
    const province=communityNormalize(url.searchParams.get('province')??''),locality=communityNormalize(url.searchParams.get('locality')??'');
    const search=communityNormalize(url.searchParams.get('q')??'');
    const offset=Math.max(0,Math.min(1000000,parseInt(url.searchParams.get('offset'),10)||0));
    const rows=await communityRows(db,`SELECT * FROM community_reports WHERE scope=? AND (?='' OR province=?) AND (?='' OR locality=?)
      ORDER BY at DESC,id LIMIT 101 OFFSET ?`,scope,province,province,locality,locality,offset);
    const all=(await communityViews(db,scope,rows.slice(0,100),now)).filter(view=>mode==='admin'||!view.hidden);
    const allowed=mode==='admin'?all:all.map(communityPublicView);
    const alerts=allowed.filter(view=>!search||communityNormalize([view.locality,view.province,view.reference,view.description,view.subtype,view.severity].join(' ')).includes(search));
    return communityReply({alerts,policy,nextOffset:rows.length>100?offset+100:null});
  }
  if(request.method!=='POST')return communityReply({error:'Método inválido.'},405);
  if(Number(request.headers.get('Content-Length'))>260000)return communityReply({error:'El envío supera el tamaño permitido.'},413);
  let input;
  try{
    const body=await request.text();
    if(body.length>260000)throw Error();
    input=JSON.parse(body);
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error();
  }catch{return communityReply({error:'Envío inválido.'},400);}
  try{
    if(mode==='follows'){
      if(!communityUuid.test(input.key??''))throw new CommunityValidation('Identificador inválido.');
      if(input.remove===true)await communityRun(db,'DELETE FROM community_follows WHERE scope=? AND actor=? AND key=?',scope,actor,input.key);
      else{
        const geometry=communityGeometry(input.geometry);
        if(geometry?.type!=='Point'||!Number.isFinite(input.radius)||input.radius<.1||input.radius>50)throw new CommunityValidation('Marcá un punto y un radio entre 100 m y 50 km.');
        const label=communityText(input.label,100)??'Zona rural';
        await communityRun(db,`INSERT INTO community_follows SELECT ?,?,?,? WHERE
          (SELECT count(*) FROM community_follows WHERE scope=? AND actor=?)<20 ON CONFLICT DO NOTHING`,scope,actor,input.key,JSON.stringify({geometry,radius:input.radius,label,reason:'Seguís la zona «'+label+'».'}),scope,actor);
      }
      return communityReply({saved:true});
    }
    if(mode==='admin'&&!id){
      const {categories,hours,overrides={}}=input;
      if(!categories||!hours||Object.keys(categories).some(key=>!Object.hasOwn(communityHours,key))||
        Object.keys(communityHours).some(key=>!Array.isArray(categories[key])||!categories[key].length||categories[key].length>35||categories[key].some(value=>!communityText(value,80))||!Number.isFinite(hours[key])||hours[key]<1||hours[key]>2160)||
        Object.entries(overrides).some(([key,value])=>{const [category,severity,...rest]=key.split('|');return rest.length||!Object.hasOwn(communityHours,category)||!communitySeverities.includes(severity)||!Number.isFinite(value)||value<1||value>2160;}))throw new CommunityValidation('Revisá el catálogo y las vigencias en horas.');
      await communityRun(db,'INSERT INTO community_policy VALUES(?,?) ON CONFLICT(scope) DO UPDATE SET data=excluded.data',scope,JSON.stringify({categories,hours,overrides}));
      return communityReply({saved:true});
    }
    if(id||mode==='update'){
      if(!row)return communityReply({error:'Aviso no disponible.'},404);
      if(!communityUuid.test(input.event??''))throw new CommunityValidation('Identificador de actualización inválido.');
      const events=await communityRows(db,'SELECT * FROM community_events WHERE scope=? AND id=? ORDER BY seq',scope,id);
      const view=communityView(row,events,now);
      let kind=input.kind,detail,expires=null,eventActor=actor;
      if(mode==='admin'){
        kind='moderar';eventActor='administración';
        const correction={};
        if(input.category!=null){
          if(!Object.hasOwn(policy.categories,input.category)||!policy.categories[input.category].includes(input.subtype))throw new CommunityValidation('Revisá la clasificación.');
          Object.assign(correction,{category:input.category,subtype:input.subtype});
        }
        if(input.severity!=null){
          if(!communitySeverities.includes(input.severity))throw new CommunityValidation('Gravedad inválida.');
          correction.severity=input.severity;
        }
        detail={correction,note:communityText(input.note,1000)};
        if(typeof input.hidden==='boolean')detail.hidden=input.hidden;
        if(input.source!=null)detail.source=communityText(input.source,300)??'';
      }else{
        if(view.hidden)return communityReply({error:'Aviso no disponible.'},404);
        if(!communityActions.includes(kind))throw new CommunityValidation('Elegí una actualización válida.');
        const location=input.geometry==null?null:communityGeometry(input.geometry);
        if(input.geometry!=null&&!location)throw new CommunityValidation('La geometría informada es inválida.');
        detail={note:communityText(input.note,1000),photo:communityPhoto(input.photo),geometry:location};
        if(communityActions.slice(0,3).includes(kind))expires=now+communityDuration(policy,view.category,view.severity,view.estimated,view.subtype);
      }
      await communityRun(db,'INSERT INTO community_events(scope,id,event,actor,kind,at,expires,data) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',scope,id,input.event,eventActor,kind,now,expires,JSON.stringify(detail));
      return communityDetail(db,scope,row,now,mode==='admin',actor);
    }
    if(!['list','check'].includes(mode))throw new CommunityValidation('Operación inválida.');
    if(!communityUuid.test(input.id??''))throw new CommunityValidation('Identificador de reporte inválido.');
    const {data,expires}=communityReport({...input,confirmed:mode==='check'||input.confirmed===true},policy,now);
    const candidates=await communityCandidates(db,scope,data.geometry,now);
    const duplicates=communityDuplicates(candidates,data).filter(item=>item.id!==input.id);
    if(mode==='check')return communityReply({duplicates});
    const existing=(await communityRows(db,'SELECT * FROM community_reports WHERE scope=? AND id=?',scope,input.id))[0];
    if(existing)return existing.actor===actor?communityDetail(db,scope,existing,now,false,actor):communityReply({error:'Identificador en uso.'},409);
    if(input.associate){
      const match=candidates.find(candidate=>candidate.id===input.associate);
      if(!match||!duplicates.some(item=>item.id===match.id))return communityReply({error:'La coincidencia ya no está disponible.'},409);
      const matched=(await communityRows(db,'SELECT * FROM community_reports WHERE scope=? AND id=?',scope,match.id))[0];
      await communityRun(db,'INSERT INTO community_events(scope,id,event,actor,kind,at,expires,data) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',scope,match.id,input.id,actor,data.ongoing?'Sigue ocurriendo':'Está solucionado',now,data.ongoing?expires:null,JSON.stringify({note:data.description,photo:data.photo,geometry:data.geometry,observed:data.observed}));
      return communityDetail(db,scope,matched,now,false,actor);
    }
    if(duplicates.length&&input.separate!==true)return communityReply({error:'Hay avisos similares. Elegí asociar el reporte o publicarlo por separado.',duplicates},409);
    const bounds=communityBounds(data.geometry);
    await communityRun(db,'INSERT INTO community_reports VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',scope,input.id,actor,JSON.stringify(data),now,expires,...bounds,communityNormalize(data.province),communityNormalize(data.locality));
    const saved=(await communityRows(db,'SELECT * FROM community_reports WHERE scope=? AND id=?',scope,input.id))[0];
    return saved.actor===actor?communityDetail(db,scope,saved,now,false,actor):communityReply({error:'Identificador en uso.'},409);
  }catch(error){
    // Los errores de SQLite pueden contener detalles del esquema y no deben
    // cruzar el límite HTTP; sólo exponemos las validaciones propias.
    if(error instanceof CommunityValidation)return communityReply({error:error.message},400);
    return communityReply({error:'No se pudo guardar el cambio comunitario.'},500);
  }
}
