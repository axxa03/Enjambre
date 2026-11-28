import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {communityApi} from '../worker/community.mjs';
import {communityDistance,communityGeometry} from '../worker/community-geometry.mjs';
import {ensureBookings} from '../worker/bookings.mjs';

const sqlite=new DatabaseSync(':memory:');
const DB={prepare(sql){return {bind(...args){const stmt=sqlite.prepare(sql);return {
  all:()=>({results:stmt.all(...args)}),run:()=>stmt.run(...args)
};}};},async batch(statements){
  sqlite.exec('BEGIN');
  try{const results=statements.map(s=>s.run());sqlite.exec('COMMIT');return results;}
  catch(error){sqlite.exec('ROLLBACK');throw error;}
}};
const env={DB,LOGISTICS_ADMIN_TOKEN:'local-test-admin'};
const author=crypto.randomUUID(),neighbor=crypto.randomUUID(),third=crypto.randomUUID(),unrelated=crypto.randomUUID();
async function api(params={},body,notebook,admin=false,status=200){
  const response=await communityApi(new Request('https://local/api/community?'+new URLSearchParams(params),{
    method:body?'POST':'GET',headers:{...(notebook?{'X-Notebook':notebook}:{}),...(admin?{Authorization:'Bearer local-test-admin'}:{})},
    body:body?JSON.stringify(body):undefined
  }),env);
  const value=await response.json();
  assert.equal(response.status,status,JSON.stringify(value));
  return value;
}
const point=(x,y)=>({type:'Point',coordinates:[x,y]});
const line=(...coordinates)=>({type:'LineString',coordinates});
const report={id:crypto.randomUUID(),description:'Hay agua sobre el camino rural',reference:'Camino al molino',
  locality:'Armstrong',province:'Santa Fe',category:'camino',subtype:'Inundación',severity:'Camino cortado',
  observed:Date.now(),ongoing:true,geometry:line([-61.84,-32.8],[-61.84,-32.76]),confirmed:true,
  photo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII='};
const id=report.id;
const review={mode:'update',id};
const action=(kind)=>({event:crypto.randomUUID(),kind});
const settings=await api();
assert.equal(communityGeometry({type:'Polygon',coordinates:[[[0,0],[0,1],[1,0],[1,1]]]}),null);
assert.equal(communityDistance(report.geometry,line([-61.89,-32.78],[-61.79,-32.78])),0);
assert.equal(communityDistance(point(-61.83,-32.78),{type:'Polygon',coordinates:[[[-61.84,-32.79],[-61.82,-32.79],[-61.82,-32.77],[-61.84,-32.77],[-61.84,-32.79]]]}),0);
await api({},report,undefined,false,401);
await api({}, {...report,confirmed:false},author,false,400);
assert.deepEqual((await api({mode:'check'},report,author)).duplicates,[]);
const posted=await api({},report,author);
assert.equal(posted.status,'Reportado');
assert.equal(posted.description,report.description);
assert.equal(posted.photo,report.photo);
assert.equal(JSON.stringify(posted).includes(author),false);
assert.equal((await api({},report,author)).id,id);
assert.equal((await api({locality:'armstrong',province:'santa fe'})).alerts.length,1);
await api({},report,neighbor,false,409);
const duplicate={...report,id:crypto.randomUUID()};
assert.equal((await api({mode:'check'},duplicate,neighbor)).duplicates[0].id,id);
await api({},duplicate,neighbor,false,409);
const merged=await api({}, {...duplicate,associate:id},neighbor);
assert.equal(merged.id,id);
assert.equal(merged.status,'Corroborado por la comunidad');
const openDetail=await api({id});
assert.equal(openDetail.history.length,1);
assert.equal(openDetail.photo,undefined);
assert.equal(openDetail.history[0].note,undefined);
assert.notDeepEqual(openDetail.geometry,report.geometry);
assert.deepEqual((await api({id},undefined,author)).geometry,report.geometry);
assert.match((await api({mode:'notifications'},undefined,author)).notifications[0].reasons[0],/aportes recientes/);
assert.equal((await api({mode:'context'},undefined,author)).alerts[0].id,id);
assert.equal((await api({mode:'context'},undefined,unrelated)).alerts.length,0);
await api({mode:'context'},undefined,undefined,false,401);
assert.equal((await api({scope:'armstrong'})).alerts.length,0);

await api({mode:'follows'},{key:crypto.randomUUID(),geometry:point(-61.84,-32.78),radius:2,label:'Mi zona'},neighbor);
await api({mode:'follows'},{key:crypto.randomUUID(),geometry:point(-68,-35),radius:2,label:'Zona distante'},unrelated);
assert.equal((await api({mode:'notifications'},undefined,neighbor)).notifications[0].reasons[0],'Seguís la zona «Mi zona».');
assert.equal((await api({mode:'notifications'},undefined,unrelated)).notifications.length,0);
assert.equal((await api(review,action('No encontré el problema'),third)).status,'En revisión');
assert.equal((await api(review,action('Está solucionado'),neighbor)).status,'En revisión');
assert.equal((await api(review,action('Está solucionado'),third)).status,'Solucionado');
assert.equal((await api({mode:'notifications'},undefined,neighbor)).notifications.length,0);
assert.equal((await api({id})).history.length,4);

await api({mode:'admin',id},{event:crypto.randomUUID(),hidden:true},neighbor,false,403);
await api({mode:'admin',id},{event:crypto.randomUUID(),hidden:true,note:'Prueba de moderación'},undefined,true);
await api({id},undefined,undefined,false,404);
assert.equal((await api({mode:'admin',id},undefined,undefined,true)).history.length,5);
await api({mode:'admin'},{...settings.policy,overrides:{'camino|Camino cortado':1}},undefined,true);
const expired={...report,id:crypto.randomUUID(),observed:Date.now()-2*3600000};
assert.equal((await api({},expired,author)).status,'Vencido');
const otherProvince={...report,id:crypto.randomUUID(),locality:'Río Cuarto',province:'Córdoba',geometry:point(-64.35,-33.13)};
await api({},otherProvince,author);
assert.equal((await api({province:'Cordoba'})).alerts[0].locality,'Río Cuarto');

const demo={...report,id:crypto.randomUUID()};
assert.equal((await api({scope:'armstrong'},demo,author)).simulated,true);
const [demoWarning]=(await api({scope:'armstrong',mode:'notifications'},undefined,author)).notifications;
assert.equal(demoWarning.alert.id,demo.id);
assert.equal(demoWarning.confirmedTrip,true);
await api({id:demo.id},undefined,undefined,false,404);

// Operaciones reales y alertas comparten una lectura de geometrías. Las
// credenciales, coordenadas de acceso y plan del viaje se quedan en el backend.
sqlite.exec(readFileSync(new URL('../drizzle/0000_notices.sql',import.meta.url),'utf8'));
sqlite.exec('CREATE TABLE notice_capacity(notice_id TEXT PRIMARY KEY,volume_m3 REAL,details TEXT); CREATE TABLE notice_phases(id TEXT PRIMARY KEY,phase TEXT)');
await ensureBookings(DB);
const trip=crypto.randomUUID(),shipment=crypto.randomUUID(),starts=Date.now()+3600000,ends=starts+3600000;
const path=line([-61.89,-32.78],[-61.79,-32.78]);
const insert=sqlite.prepare('INSERT INTO notices VALUES(?,?,?,?,?,?,?,?,?)');
insert.run(trip,author,'oferta','armstrong','tortugas',starts,ends,3,'Viaje de prueba');
insert.run(shipment,neighbor,'pedido','armstrong','tortugas',starts,ends,1,'Pedido de prueba');
const cap=sqlite.prepare('INSERT INTO notice_capacity VALUES(?,?,?)');
cap.run(trip,4,JSON.stringify({baseGeometry:path.coordinates}));
cap.run(shipment,1,JSON.stringify({pickup:[-32.78,-61.84],delivery:[-32.78,-61.79]}));
sqlite.prepare("INSERT INTO bookings(id,trip,shipment,driver,neighbor,state,version,expires,plan,event,updated,action_id) VALUES (?,?,?,?,?,'confirmado',1,?,?,?,?,?)")
  .run(crypto.randomUUID(),trip,shipment,author,neighbor,ends,JSON.stringify({geometry:path}),'Viaje confirmado',Date.now(),crypto.randomUUID());
const real={...report,id:crypto.randomUUID(),separate:true,observed:Date.now(),estimated:12};
await api({},real,third);
// El vecino de este pedido jamás participa en un viaje confirmado. Su
// acceso se deriva del retiro y la entrega, igual que en el chat principal.
const requestOnly=crypto.randomUUID(),soloOrder=crypto.randomUUID();
insert.run(soloOrder,requestOnly,'pedido','armstrong','tortugas',starts,ends,1,'Pedido sin viajante');
cap.run(soloOrder,1,JSON.stringify({pickup:[-32.78,-61.84],delivery:[-32.78,-61.79]}));
const distant={...real,id:crypto.randomUUID(),geometry:point(-65,-35)};
await api({},distant,third);
const {notifications:requestAlerts}=await api({mode:'notifications'},undefined,requestOnly);
assert.deepEqual(requestAlerts.map(item=>item.alert.id),[real.id]);
assert.deepEqual(requestAlerts[0].operations,[soloOrder]);
assert.equal(requestAlerts[0].confirmedTrip,false);
const privateContext=await api({id:real.id},undefined,requestOnly);
assert.deepEqual(privateContext.geometry,real.geometry);
const distantContext=await api({id:distant.id},undefined,requestOnly);
assert.equal(distantContext.reference,'Ubicación aproximada');
assert.equal(distantContext.hasPhoto,false);
assert.equal(distantContext.photo,undefined);
await api({mode:'follows'},{key:crypto.randomUUID(),geometry:point(-61.84,-32.78),radius:2,label:'Zona del autor'},third);
const ownContext=(await api({mode:'context'},undefined,third)).alerts.find(alert=>alert.id===real.id);
assert.deepEqual(ownContext.geometry,real.geometry);
assert.equal(ownContext.reference,real.reference);
assert.equal(ownContext.hasPhoto,true);
// Cien avisos posteriores con el mismo instante fuerzan una segunda página.
// Se cargan directo para aislar el límite de búsqueda de las validaciones de publicación.
const newer=sqlite.prepare(`INSERT INTO community_reports
  SELECT scope,?,actor,data,at+1,expires,south,west,north,east,province,locality
  FROM community_reports WHERE scope='real' AND id=?`);
for(let i=0;i<100;i++)newer.run(crypto.randomUUID(),real.id);
assert((await api({mode:'check'},{...real,id:crypto.randomUUID()},third)).duplicates.some(item=>item.id===real.id));
for(const owner of [author,neighbor]){
  const notices=(await api({mode:'notifications'},undefined,owner)).notifications;
  const entry=notices.find(item=>item.alert.id===real.id);
  assert.equal(entry.confirmedTrip,true);
  assert.deepEqual(entry.operations,[owner===author?trip:shipment]);
  assert(!JSON.stringify(entry).includes(JSON.stringify(path.coordinates)));
}
assert.equal((await api({mode:'notifications'},undefined,unrelated)).notifications.length,0);
console.log('Alertas comunitarias: persistencia, permisos, geometrías, vencimiento, duplicados, contradicciones, segmentación y simulación.');
