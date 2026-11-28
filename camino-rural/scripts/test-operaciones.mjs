import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import './build-demo.mjs';
const {default:worker}=await import('../dist/server/index.js');
import {demoPolicy} from '../worker/tariffs.mjs';
import {ensureBookings} from '../worker/bookings.mjs';

// Cloudflare puede cancelar el I/O de la primera solicitud al cerrar el chat.
// Otra solicitud debe preparar el esquema aunque la anterior no termine.
let abandoned=true;
const canceledDb={prepare:()=>({bind:()=>({run:()=>abandoned?new Promise(()=>{}):Promise.resolve()})})};
void ensureBookings(canceledDb);
abandoned=false;
assert.equal(await Promise.race([
  ensureBookings(canceledDb).then(()=>true),
  new Promise(resolve=>setImmediate(()=>resolve(false)))
]),true,'Una solicitud nueva no espera la inicialización cancelada de otra');

const sqlite=new DatabaseSync(':memory:');
sqlite.exec(readFileSync('drizzle/0000_notices.sql','utf8'));
const db={prepare(sql){return {bind(...args){const q=sqlite.prepare(sql);return {run:()=>q.run(...args),all:()=>({results:q.all(...args)})};}};},
  batch(items){sqlite.exec('BEGIN');try{const rows=items.map(i=>i.run());sqlite.exec('COMMIT');return rows;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
const env={DB:db,LOGISTICS_ADMIN_TOKEN:crypto.randomUUID()};
const driver=crypto.randomUUID(),neighbor=crypto.randomUUID(),third=crypto.randomUUID();
const originalFetch=globalThis.fetch,originalNow=Date.now;
const tripStart=Date.parse('2099-01-10T10:00:00-03:00');
let now=tripStart-4*3600000;
let beforeMatrix=null,geometryUnavailable=false;
Date.now=()=>now;
// Matriz controlada para comprobar orden y horarios sin afirmar kilómetros
// reales. Los fallos del proveedor se cubren en test-routes.
globalThis.fetch=async uri=>{
  const url=new URL(uri),coords=url.pathname.split('/').at(-1).split(';').map(v=>v.split(',').map(Number));
  if(url.pathname.startsWith('/table/')){
    const before=beforeMatrix;beforeMatrix=null;
    if(before)await before();
    const distances=coords.map(a=>coords.map(b=>Math.round(Math.hypot(a[0]-b[0],a[1]-b[1])*100000)));
    return Response.json({code:'Ok',distances,durations:distances.map(row=>row.map(m=>m/10))});
  }
  if(geometryUnavailable)return new Response('',{status:503});
  return Response.json({code:'Ok',routes:[{distance:coords.slice(1).reduce((s,p,i)=>s+Math.hypot(p[0]-coords[i][0],p[1]-coords[i][1])*100000,0),duration:120,geometry:{type:'LineString',coordinates:coords}}]});
};
async function call(path,owner,input,status=200,admin){
  const response=await worker.fetch(new Request('https://demo'+path,{method:input?'POST':'GET',headers:{'X-Notebook':owner,Authorization:'Bearer '+(admin??''),'Content-Type':'application/json'},body:input?JSON.stringify(input):undefined}),env);
  const data=await response.json();assert.equal(response.status,status,JSON.stringify(data));return data;
}
const cmd=(owner,input,status)=>call('/api/bookings',owner,{actionId:crypto.randomUUID(),...input},status);
const truck={type:'camioneta',brand:'Demo',model:'A',fuel:'gasoil',litersPer100Km:10,maxKg:60,volumeM3:3,lengthM:4,widthM:2,heightM:2,restrictions:[],compartments:[{name:'caja',maxKg:60,volumeM3:3}]};
const vehicleId=crypto.randomUUID();
const common={origin:'A',destination:'B',alias:'Perfil',logisticsConfirmed:true,start:'2099-01-10T10:00',end:'2099-01-10T12:00'};
const trip={...common,id:crypto.randomUUID(),kind:'oferta',detail:'Viaje propio',kg:50,minimumFee:500,vehicleId,loads:[{name:'caja',available:true,kg:0,volumeM3:0}],coordinates:{origin:[-32,-61],destination:[-32.1,-61]}};
const order={...common,id:crypto.randomUUID(),kind:'pedido',cargo:{safety:'ordinaria',category:'general',needs:[]},detail:'Caja',quantity:1,kg:30,widthM:.4,lengthM:.6,heightM:.3,coordinates:{origin:[-32.02,-61.01],destination:[-32.05,-61.02]}};
try{
  const version=readFileSync('VERSION','utf8').trim();
  for(const path of ['/','/admin']){
    const html=await (await worker.fetch(new Request('https://demo'+path),env)).text();
    assert.ok(html.includes('v'+version)&&!html.includes('{{VERSION}}'));
  }
  assert.equal((await call('/api/version',driver)).version,version);
  // Un perfil sin vehículos puede revisar el espacio que declaró para su viaje.
  for(const vehicleType of ['auto','pickup']){
    const capacity={vehicleType,kg:42,availableVolumeM3:.7};
    assert.deepEqual(await call('/api/vehicles/capacity',third,capacity),{free:{kg:42,volumeM3:.7},maxKg:42,volumeM3:.7});
  }
  const compartment=truck.compartments[0];
  const registerBay=(bay,status)=>call('/api/vehicles',driver,{id:vehicleId,vehicle:{...truck,equipment:['posición vertical'],compartments:[bay]}},status);
  await registerBay({...compartment,lengthM:1},400);
  await registerBay({...compartment,lengthM:5,widthM:1,heightM:1},400);
  await call('/api/vehicles',driver,{id:vehicleId,vehicle:{...truck,compartments:[compartment,{...compartment,name:'cabina'}]}});
  // La cabina cerrada aporta cero espacio para pedidos y su equipaje reduce el límite global.
  const previewCapacity={id:vehicleId,kg:35,loads:[{name:'caja',available:true,kg:5,volumeM3:.5},{name:'cabina',available:false,kg:20,volumeM3:1}]};
  assert.deepEqual(await call('/api/vehicles/capacity',driver,previewCapacity),{free:{kg:35,volumeM3:1.5},maxKg:60,volumeM3:3});
  await call('/api/vehicles/capacity',driver,{...previewCapacity,kg:36},400);
  await call('/api/vehicles/capacity',neighbor,previewCapacity,404);
  await registerBay({...compartment,lengthM:1,widthM:.9,heightM:.8},200);
  await call('/api/notices',driver,trip);
  const preview=await call('/api/notices/preview-offers',neighbor,{draft:order});
  assert.equal(preview.offers.length,1);
  assert.ok(preview.offers[0].amount>0&&preview.offers[0].deliveryAt>=tripStart);
  assert.ok(!('owner' in preview.offers[0])&&!('geometry' in preview.offers[0]));
  assert.deepEqual(await call('/api/notices/preview-offers',neighbor,{draft:order,offset:3}),{offers:[],unverified:0,nextOffset:null});
  geometryUnavailable=true;
  assert.deepEqual(await call('/api/notices/preview-offers',neighbor,{draft:order}),{offers:[],unverified:1,nextOffset:null});
  geometryUnavailable=false;
  assert.deepEqual((await call('/api/notices/preview-offers',driver,{draft:order})).offers,[]);
  const largeEstimate={...order,estimate:{kg:55}};
  assert.deepEqual((await call('/api/notices/preview-offers',neighbor,{draft:largeEstimate})).offers,[]);
  // Buscar desde el borrador no publica, manda notificaciones ni inicia un turno.
  for(const table of ['bookings','visible_quotes','match_events'])assert.equal(sqlite.prepare('SELECT count(*) AS qty FROM '+table).get().qty,0);
  assert.equal(sqlite.prepare("SELECT count(*) AS qty FROM notices WHERE kind='pedido'").get().qty,0);
  await call('/api/notices',neighbor,order);
  const consulted=await cmd(neighbor,{action:'consultar',trip:trip.id,shipment:order.id});
  assert.equal(consulted.quote.amount,preview.offers[0].amount);
  // El mismo encuentro se ve desde ambos perfiles y queda una sola vez al recargar.
  for(const who of [driver,neighbor,neighbor]){
    await call('/api/notices',who);
    const feed=(await call('/api/bookings',who)).notifications;
    assert.equal(feed.filter(n=>n.kind==='match').length,1);
    assert.equal(feed[0].label,who===driver?trip.detail:order.detail);
  }
  assert.deepEqual((await call('/api/bookings',third)).notifications,[]);
  await call('/api/admin',driver,null,403);
  const manualPolicy={...demoPolicy,fuelPrices:{gasoil:1200},minimum:100};
  await call('/api/admin',driver,{...manualPolicy,minimum:100000},200,env.LOGISTICS_ADMIN_TOKEN);
  assert.equal((await call('/api/notices/preview-offers',neighbor,{draft:order})).offers[0].amount,100000);
  // Una cotización ya emitida conserva su valor durante el turno vigente.
  assert.equal((await cmd(neighbor,{action:'consultar',trip:trip.id,shipment:order.id})).quote.amount,consulted.quote.amount);
  // Un peso central de 30 kg cabría en el viaje; su máximo confirmado de 52 kg no cabe.
  const bulky={...order,id:crypto.randomUUID(),estimate:{kg:52,lengthM:.8}};
  await call('/api/notices',third,bulky,400);
  await call('/api/notices',third,{...bulky,estimateConfirmed:true,estimate:{kg:29}},400);
  await call('/api/notices',third,{...bulky,estimateConfirmed:true});
  const tooLong={...order,id:crypto.randomUUID(),lengthM:1.2};
  await call('/api/notices',third,tooLong);
  const denied=await cmd(third,{trip:trip.id,shipment:tooLong.id,action:'consultar'},400);
  assert.match(denied.error,/no cabe/);
  // El mismo bulto cabe acostado, pero su altura de 95 cm supera los 80 cm
  // útiles del sector cuando el vecino exige que se transporte de pie.
  const tall={...order,id:crypto.randomUUID(),heightM:.95,cargo:{...order.cargo,needs:['posición vertical']}};
  await call('/api/notices',third,tall);
  assert.ok(!(await call('/api/notices',third)).matches.some(m=>m.id===trip.id&&m.mine===tall.id));
  assert.match((await cmd(third,{trip:trip.id,shipment:tall.id,action:'consultar'},400)).error,/no cabe/);
  const rotatable={...tall,id:crypto.randomUUID(),cargo:order.cargo};
  await call('/api/notices',third,rotatable);
  assert.ok((await call('/api/notices',third)).matches.some(m=>m.id===trip.id&&m.mine===rotatable.id));
  assert.equal((await cmd(third,{trip:trip.id,shipment:rotatable.id,action:'consultar'})).quote.amount,100000);
  await call('/api/admin',driver,manualPolicy,200,env.LOGISTICS_ADMIN_TOKEN);
  const reserved=sqlite.prepare('SELECT n.kg,c.volume_m3,c.details FROM notices n JOIN notice_capacity c ON n.id=c.notice_id WHERE n.id=?').get(bulky.id);
  assert.equal(reserved.kg,52);assert.ok(Math.abs(reserved.volume_m3-.8*.4*.3)<1e-10);
  assert.equal(JSON.parse(reserved.details).estimate.reported.kg,30);
  await cmd(third,{trip:trip.id,shipment:bulky.id,action:'consultar'},400);
  const ids={trip:trip.id,shipment:order.id};
  const quote=await cmd(neighbor,{...ids,action:'consultar'});assert.ok(quote.quote.amount>=100);assert.ok(quote.extraKm>0);assert.ok(quote.deliveryAt>=tripStart);assert.equal(typeof quote.meetsMinimum,'boolean');assert.equal(quote.income,undefined);
  await cmd(third,{...ids,action:'consultar'},403);
  let board=await cmd(neighbor,{...ids,action:'seleccionar',waitMinutes:40,proposal:250});
  const id=board.deals[0].id;
  assert.ok(!(await call('/api/notices',driver)).matches.some(m=>m.id===order.id));
  const noticeState=async(who,id)=>(await call('/api/notices',who)).mine.find(n=>n.id===id).displayState;
  assert.equal(await noticeState(driver,trip.id),'solicitudes pendientes');
  assert.equal(await noticeState(neighbor,order.id),'negociación');
  assert.equal(await noticeState(third,tooLong.id),'buscando coincidencias');
  await cmd(neighbor,{...ids,action:'consultar'},409);
  async function change(who,action,more={},status=200){
    const version=board.deals.find(b=>b.id===id).version;
    const response=await cmd(who,{id,version,action,...more},status);
    if(status===200)board=response;
  }
  await change(neighbor,'proponer',{amount:500},400);
  await change(driver,'proponer',{amount:300});await change(neighbor,'acordar');
  await change(neighbor,'confirmar',{acceptRestrictions:true},400);
  await change(driver,'confirmar',{acceptRestrictions:true});
  assert.equal(board.deals[0].code,null);assert.equal(board.deals[0].state,'confirmado');
  assert.equal(await noticeState(driver,trip.id),'confirmado con pedidos');
  assert.equal(await noticeState(neighbor,order.id),'confirmado');
  const planPath='/api/trip-plan?trip='+trip.id;
  const routeFeed=(await call('/api/bookings',neighbor)).notifications.filter(n=>n.kind==='route');
  assert.equal(routeFeed.length,1);assert.equal(routeFeed[0].label,null);
  const driverPlan=await call(planPath,driver);
  assert.equal(driverPlan.usedKg,order.kg);assert.ok(driverPlan.geometry);
  const neighborPlan=await call(planPath,neighbor);
  assert.deepEqual(Object.keys(neighborPlan),['stops']);
  assert.deepEqual(neighborPlan.stops.map(s=>s.point),[order.coordinates.origin,order.coordinates.destination]);
  await call(planPath,third,null,404);
  const otherOrder={...order,id:crypto.randomUUID()};await call('/api/notices',third,otherOrder);
  await cmd(third,{trip:trip.id,shipment:otherOrder.id,action:'consultar'},400);
  const secret=(await call('/api/bookings',neighbor)).deals[0].code;
  now=tripStart-3599999;await change(neighbor,'cancelar',{},400);
  await change(driver,'preparar');
  const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXioAAAAASUVORK5CYII=';
  await change(driver,'retirar',{photo:'data:text/html;base64,QUJD'},400);
  await change(driver,'retirar',{photo:pixel});
  const photoId=board.history.find(entry=>entry.booking===id&&entry.state==='retirado').photo;
  assert.ok(photoId);
  for(const who of [neighbor,driver])assert.equal((await call('/api/bookings?photo='+photoId,who)).content,pixel);
  await call('/api/bookings?photo='+photoId,third,null,404);
  await change(driver,'iniciar');
  await change(driver,'incidencia',{cause:'Clima'});await change(neighbor,'liberar',{},400);
  await change(driver,'reanudar');assert.equal(board.deals[0].state,'en tránsito');
  await change(driver,'entregar',{code:'incorrecto'},400);await change(driver,'entregar',{code:secret});await change(driver,'finalizar');
  const admin=await call('/api/admin',driver,null,200,env.LOGISTICS_ADMIN_TOKEN);assert.equal(admin.metrics.liquidadoSimulado,300);assert.ok(admin.metrics.coincidenciasDetectadas>=1);assert.equal(JSON.parse(admin.policyHistory[0].value).fuelPrices.gasoil,1200);
  const ownBoard=await call('/api/bookings',third);assert.deepEqual(ownBoard.history,[]);
  const secondIds={trip:trip.id,shipment:otherOrder.id};
  await cmd(third,{...secondIds,action:'seleccionar',waitMinutes:1},400);
  await cmd(third,{...secondIds,action:'seleccionar',waitMinutes:20});now+=20*60000;
  assert.equal((await call('/api/bookings',third)).deals[0].state,'vencido');
  now=tripStart-7200000;
  const latest=await cmd(third,{...secondIds,action:'seleccionar',waitMinutes:90});
  const next=latest.deals.find(d=>d.state==='pendiente de confirmación');
  const accepted=await cmd(driver,{id:next.id,version:next.version,action:'confirmar',acceptRestrictions:true});
  now=tripStart-3600000;
  const canceled=await cmd(third,{id:next.id,version:accepted.deals.find(d=>d.id===next.id).version,action:'cancelar'});
  assert.ok(canceled.deals.some(d=>d.state==='cancelado'));
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM cancellation_reviews').get().n,0);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM penalty_levels').get().n,0);
  const releasedPlan=await call(planPath,driver);
  assert.equal(releasedPlan.usedKg,0);assert.ok(releasedPlan.stops.every(s=>!s.orderId));
  await call(planPath,third,null,404);
  now=tripStart-2*3600000;
  const alternative={...trip,id:crypto.randomUUID(),start:'2099-01-10T10:15'};
  await call('/api/notices',driver,alternative);
  let changeBoard=await cmd(third,{...secondIds,action:'seleccionar',waitMinutes:90});
  const booking=changeBoard.deals.find(d=>d.state==='pendiente de confirmación').id;
  async function rescheduleStep(who,action,extra={},status=200){
    const result=await cmd(who,{id:booking,version:changeBoard.deals.find(d=>d.id===booking).version,action,...extra},status);
    if(status===200)changeBoard=result;
    return result;
  }
  await rescheduleStep(driver,'confirmar',{acceptRestrictions:true});
  await rescheduleStep(driver,'incidencia',{cause:'Camino cortado'});
  await rescheduleStep(driver,'reprogramar',{trip:alternative.id});
  const originalAmount=changeBoard.deals.find(d=>d.id===booking).amount;
  const editAlternate=start=>call('/api/manage',driver,{id:alternative.id,action:'editar',detail:alternative.detail,start,end:alternative.end});
  // El viajante cambia la alternativa justo mientras se está calculando la
  // ruta. Aceptar debe conservar el original y no crear otra reserva.
  beforeMatrix=()=>editAlternate('2099-01-10T10:20');
  await rescheduleStep(third,'aceptar reprogramación',{waitMinutes:45},409);
  const duringIncident=(await call('/api/bookings',third)).deals;
  assert.equal(duringIncident.find(d=>d.id===booking).state,'incidencia');
  assert.equal(duringIncident.find(d=>d.id===booking).proposedStart,Date.parse(alternative.start+':00-03:00'));
  assert.ok(!duringIncident.some(d=>d.trip===alternative.id));
  assert.match((await rescheduleStep(third,'aceptar reprogramación',{waitMinutes:45},409)).error,/Cambiaron los horarios/);
  await rescheduleStep(driver,'reprogramar',{trip:alternative.id});
  await rescheduleStep(third,'aceptar reprogramación',{waitMinutes:15},400);
  // La matriz sigue disponible, pero cotizar geometrías falla. Un importe
  // ya acordado puede pasar a otro viaje y confirmarse con ese mismo importe.
  geometryUnavailable=true;
  await rescheduleStep(third,'aceptar reprogramación',{waitMinutes:45});
  assert.ok(changeBoard.deals.some(d=>d.id===booking&&d.state==='liberado'));
  const scheduled=changeBoard.deals.find(d=>d.trip===alternative.id&&d.state==='pendiente de confirmación');
  assert.equal(scheduled.amount,originalAmount);
  assert.equal(scheduled.requestedMinutes,45);
  assert.equal(scheduled.expires,now+20*60000);
  const extendedBoard=await cmd(driver,{id:scheduled.id,version:scheduled.version,action:'proponer',amount:originalAmount,acceptLonger:true});
  const extended=extendedBoard.deals.find(d=>d.id===scheduled.id);
  assert.equal(extended.expires,now+45*60000);
  const reaccepted=(await cmd(third,{id:extended.id,version:extended.version,action:'acordar'})).deals.find(d=>d.id===scheduled.id);
  const rescheduled=(await cmd(driver,{id:reaccepted.id,version:reaccepted.version,action:'confirmar',acceptRestrictions:true})).deals.find(d=>d.id===scheduled.id);
  assert.equal(rescheduled.state,'confirmado');assert.equal(rescheduled.amount,originalAmount);
  geometryUnavailable=false;
  const sharedTrip={...trip,id:crypto.randomUUID(),minimumFee:500};
  await call('/api/notices',driver,sharedTrip);
  for(const [kg,amount] of [[30,350],[30,300],[20,180]]){
    const candidate={...order,id:crypto.randomUUID(),kg,detail:'Carga de '+kg+' kg por $'+amount};
    await call('/api/notices',neighbor,candidate);
    await cmd(neighbor,{trip:sharedTrip.id,shipment:candidate.id,action:'seleccionar',proposal:amount,waitMinutes:45});
  }
  const combine='/api/combinations?trip='+sharedTrip.id;
  await call(combine,neighbor,null,404);
  const suggested=await call(combine,driver);
  assert.deepEqual(suggested.items.map(r=>r.amount),[350,180]);assert.equal(suggested.projected,530);
  assert.equal(suggested.confirmed,0);assert.equal(suggested.reaches,true);
  assert.equal(suggested.economics,undefined);
  await call(combine.replace('/api/combinations','/api/admin/economics/trip'),driver,null,403);
  const privateSuggestion=await call(combine.replace('/api/combinations','/api/admin/economics/trip'),driver,null,200,env.LOGISTICS_ADMIN_TOKEN);
  assert.equal(privateSuggestion.economics.income,530);
  assert.equal(privateSuggestion.economics.vehicle.price,1200);
  assert.ok(privateSuggestion.economics.originalKm>0);
  assert.ok(privateSuggestion.economics.modifiedKm>=privateSuggestion.economics.originalKm);
  const pendingDeals=(await call('/api/bookings',driver)).deals.filter(d=>d.trip===sharedTrip.id);
  assert.ok(pendingDeals.every(d=>d.state==='negociación'));
  await call('/api/manage',driver,{id:sharedTrip.id,action:'minimum',minimumFee:600});
  assert.equal((await call(combine,driver)).reaches,false);
  const partial={...order,id:crypto.randomUUID(),partiallyDeclared:true,cargo:{safety:'ordinaria',category:'alimentos',needs:[]}};
  await call('/api/notices',third,{...partial,cargo:null},400);
  await call('/api/notices',third,{...partial,cargo:{...partial.cargo,safety:'peligrosa'}},400);
  const cold={...partial,id:crypto.randomUUID(),cargo:{...partial.cargo,needs:['refrigeración']}};
  await call('/api/notices',third,cold);
  await cmd(third,{action:'consultar',shipment:cold.id,trip:sharedTrip.id},400);
  await call('/api/notices',third,partial);
  sqlite.prepare("UPDATE notice_capacity SET details=json_remove(details,'$.cargo') WHERE notice_id=?").run(partial.id);
  await cmd(third,{action:'consultar',shipment:partial.id,trip:sharedTrip.id},400);
  const declaration={id:partial.id,action:'declarar carga',cargo:partial.cargo};
  await call('/api/manage',neighbor,declaration,404);await call('/api/manage',third,declaration);
  const reservedCargo=await cmd(third,{action:'seleccionar',shipment:partial.id,trip:sharedTrip.id,waitMinutes:20});
  const chosen=reservedCargo.deals.find(d=>d.shipment===partial.id);
  const confirmCargo={id:chosen.id,action:'confirmar',version:chosen.version,acceptRestrictions:true};
  await cmd(driver,confirmCargo,400);
  const protectedPolicy={...demoPolicy,fuelPrices:{gasoil:1200},prohibitedCargo:['alimentos']};
  await call('/api/admin',driver,protectedPolicy,200,env.LOGISTICS_ADMIN_TOKEN);
  await cmd(driver,{...confirmCargo,acceptPartial:true},400);
  await call('/api/admin',driver,{...protectedPolicy,prohibitedCargo:[]},200,env.LOGISTICS_ADMIN_TOKEN);
  await cmd(driver,{...confirmCargo,acceptPartial:true});
  // Dos perfiles independientes negocian el mismo bulto sin reservar espacio.
  const driverB=crypto.randomUUID(),vehicleB=crypto.randomUUID();
  await call('/api/vehicles',driverB,{id:vehicleB,vehicle:truck});
  const raceTrips=[{...trip,id:crypto.randomUUID()},{...trip,id:crypto.randomUUID(),vehicleId:vehicleB}];
  await call('/api/notices',driver,raceTrips[0]);await call('/api/notices',driverB,raceTrips[1]);
  const raceOrder={...order,id:crypto.randomUUID(),kg:3,endpoints:['Veterinaria','Tranquera verde frente al molino']};
  await call('/api/notices',neighbor,raceOrder);
  const first={trip:raceTrips[0].id,shipment:raceOrder.id},second={...first,trip:raceTrips[1].id};
  await cmd(neighbor,{...first,action:'seleccionar',waitMinutes:15},400);
  const begin=async(ids,waitMinutes)=> (await cmd(neighbor,{...ids,action:'seleccionar',proposal:200,waitMinutes})).deals.find(b=>b.trip===ids.trip&&b.shipment===ids.shipment&&b.state==='negociación');
  const a=await begin(first,20),b=await begin(second,45);
  now+=6*60000;
  async function reply(owner,deal,action,input={}){
    return (await cmd(owner,{id:deal.id,version:deal.version,action,...input})).deals.find(d=>d.id===deal.id);
  }
  const counterA=await reply(driver,a,'proponer',{amount:210});
  assert.equal(counterA.expires,now+20*60000);
  const counterB=await reply(driverB,b,'proponer',{amount:220,acceptLonger:true});
  assert.equal(counterB.expires,now+45*60000);
  now+=20*60000;
  const expired=(await call('/api/bookings',neighbor)).deals;
  assert.equal(expired.find(d=>d.id===a.id).state,'vencido');
  assert.equal(expired.find(d=>d.id===b.id).state,'negociación');
  const readyA=await reply(driver,await begin(first,20),'acordar');
  const readyB=await reply(neighbor,counterB,'acordar');
  const compete=(owner,deal)=>worker.fetch(new Request('https://demo/api/bookings',{method:'POST',headers:{'X-Notebook':owner},body:JSON.stringify({id:deal.id,version:deal.version,action:'confirmar',actionId:crypto.randomUUID(),acceptRestrictions:true})}),env);
  const outcomes=await Promise.all([compete(driver,readyA),compete(driverB,readyB)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,409]);
  const loads=await Promise.all(raceTrips.map((t,i)=>call('/api/trip-plan?trip='+t.id,i?driverB:driver)));
  assert.deepEqual(loads.map(p=>p.usedKg).sort(),[0,3]);
  const winner=loads.findIndex(p=>p.usedKg===3),host=winner?driverB:driver,won=raceTrips[winner];
  const unrelated={...raceOrder,id:crypto.randomUUID()};
  await call('/api/notices',neighbor,unrelated);
  const fresh={shipment:unrelated.id,trip:raceTrips[0].id};
  const visible=await cmd(neighbor,{...fresh,action:'consultar'});
  now+=60000;
  assert.equal((await cmd(neighbor,{...fresh,action:'consultar'})).expires,visible.expires);
  now=visible.expires;
  await cmd(neighbor,{...fresh,action:'seleccionar'},409);
  const independent={...fresh,trip:raceTrips[1].id};
  await cmd(neighbor,{...independent,action:'descartar'});
  await cmd(neighbor,{...independent,action:'consultar'},409);
  const quoteRows=sqlite.prepare('SELECT value FROM initial_quotes JOIN bookings ON bookings.id=initial_quotes.booking WHERE shipment=?').all(raceOrder.id);
  assert.ok(quoteRows.every(r=>{const q=JSON.parse(r.value);return q.expires-q.available===20*60000&&q.fuelReference.manual;}));
  const agreed=(await call('/api/bookings',neighbor)).deals.find(d=>d.shipment===raceOrder.id&&d.state==='confirmado').amount;
  for(let i=0;i<2;i++){
    const another={...raceOrder,id:crypto.randomUUID(),detail:'Caja '+i};
    await call('/api/notices',neighbor,another);
    const ids={trip:won.id,shipment:another.id};
    const estimate=await cmd(neighbor,{...ids,action:'consultar'});
    const deal=(await cmd(neighbor,{...ids,action:'seleccionar'})).deals.find(d=>d.shipment===another.id);
    assert.equal(deal.amount,estimate.quote.amount);
    await reply(host,deal,'confirmar',{acceptRestrictions:true});
  }
  const joined=await call('/api/trip-plan?trip='+won.id,host);
  assert.equal(joined.stops.filter(s=>s.items).length,1);
  assert.equal(joined.stops.find(s=>s.items).items.length,3);
  assert.equal((await call('/api/bookings',host)).deals.find(d=>d.shipment===raceOrder.id&&d.state==='confirmado').amount,agreed);
  // Son pedidos distintos: el índice de asignación por bulto no protege
  // el último espacio del viaje. Ambos compradores ven capacidad antes
  // de confirmar y sólo una confirmación puede consumir esos 30 kg.
  const lastSpace={...trip,id:crypto.randomUUID()};
  await call('/api/notices',driver,lastSpace);
  const pendingSpace=[];
  for(const customer of [neighbor,third]){
    const parcel={...order,id:crypto.randomUUID(),kg:30};
    await call('/api/notices',customer,parcel);
    const board=await cmd(customer,{action:'seleccionar',trip:lastSpace.id,shipment:parcel.id,waitMinutes:20});
    pendingSpace.push(board.deals.find(deal=>deal.shipment===parcel.id));
  }
  const attempts=await Promise.all(pendingSpace.map(deal=>compete(driver,deal)));
  assert.deepEqual(attempts.map(response=>response.status).sort(),[200,409]);
  const occupied=await call('/api/trip-plan?trip='+lastSpace.id,driver);
  assert.equal(occupied.usedKg,30);
  const declined=pendingSpace[attempts.findIndex(r=>r.status===409)];
  await cmd(driver,{action:'confirmar',id:declined.id,version:declined.version,acceptRestrictions:true},400);
  assert.equal((await call('/api/trip-plan?trip='+lastSpace.id,driver)).usedKg,30);

  const roundTrip={...trip,id:crypto.randomUUID(),returnToStart:true,returnStart:'2099-01-10T11:00'};
  await call('/api/notices',driver,roundTrip);
  const roundOrder={...order,id:crypto.randomUUID()};
  await call('/api/notices',neighbor,roundOrder);
  const roundQuote={trip:roundTrip.id,shipment:roundOrder.id,action:'consultar'};
  const initialQuote=await cmd(neighbor,roundQuote);
  const roundPath='/api/trip-plan?trip='+roundTrip.id;
  const initialRound=await call(roundPath,driver);
  const edit={id:roundTrip.id,action:'editar',detail:roundTrip.detail,start:roundTrip.start,end:roundTrip.end};
  await call('/api/manage',driver,{...edit,start:'2099-01-11T10:00',end:'2099-01-11T12:00'},400);
  await call('/api/manage',driver,{...edit,returnStart:edit.end},400);
  await call('/api/manage',neighbor,{...edit,returnStart:'2099-01-10T11:15'},404);
  now+=60000;
  await call('/api/manage',driver,{...edit,detail:'Sólo cambió la descripción'});
  assert.equal((await cmd(neighbor,roundQuote)).expires,initialQuote.expires);
  await call('/api/manage',driver,{...edit,returnStart:'2099-01-10T11:15'});
  assert.equal((await cmd(neighbor,roundQuote)).expires,now+20*60000);
  const editedRound=await call(roundPath,driver);
  assert.equal(editedRound.durationMinutes-initialRound.durationMinutes,15,'Editar solo el regreso invalida el plan anterior');
  await call('/api/manage',driver,{...edit,start:'2099-01-11T10:00',end:'2099-01-11T12:00',returnStart:'2099-01-11T11:30'});
  const shifted=(await call('/api/notices',driver)).mine.find(notice=>notice.id===roundTrip.id);
  assert.equal(shifted.starts,Date.parse('2099-01-11T10:00:00-03:00'));
  assert.equal(shifted.returnStarts,Date.parse('2099-01-11T11:30:00-03:00'));
  // La publicación guarda el consumo de referencia sin crear una ficha.
  for(const [vehicleType,consumption] of [['auto',10],['pickup',9]]){
    const {vehicleId,loads,...generic}=trip;
    const id=crypto.randomUUID();
    await call('/api/notices',third,{...generic,id,vehicleType,availableVolumeM3:.7});
    const stored=JSON.parse(sqlite.prepare('SELECT details FROM notice_capacity WHERE notice_id=?').get(id).details);
    assert.equal(stored.vehicleType,vehicleType);
    assert.equal(stored.vehicle.litersPer100Km,consumption);
    assert.equal(stored.vehicleId,undefined);
  }
  console.log('Worker completo: oferta, acuerdo, confirmación, capacidad, plazos, código, liquidación, historial privado y administración verificados.');
}finally{globalThis.fetch=originalFetch;Date.now=originalNow;sqlite.close();}
