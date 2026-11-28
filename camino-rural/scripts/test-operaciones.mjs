import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import './build-demo.mjs';
const {default:worker}=await import('../dist/server/index.js');
import {demoPolicy} from '../worker/tariffs.mjs';

const sqlite=new DatabaseSync(':memory:');
sqlite.exec(readFileSync('drizzle/0000_notices.sql','utf8'));
const db={prepare(sql){return {bind(...args){const q=sqlite.prepare(sql);return {run:()=>q.run(...args),all:()=>({results:q.all(...args)})};}};},
  batch(items){sqlite.exec('BEGIN');try{const rows=items.map(i=>i.run());sqlite.exec('COMMIT');return rows;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
const env={DB:db,LOGISTICS_ADMIN_TOKEN:crypto.randomUUID()};
const driver=crypto.randomUUID(),neighbor=crypto.randomUUID(),third=crypto.randomUUID();
const originalFetch=globalThis.fetch,originalNow=Date.now;
const tripStart=Date.parse('2099-01-10T10:00:00-03:00');
let now=tripStart-4*3600000;
Date.now=()=>now;
// Matriz controlada para comprobar orden y horarios sin afirmar kilómetros
// reales. Los fallos del proveedor se cubren en test-routes.
globalThis.fetch=async uri=>{
  const url=new URL(uri),coords=url.pathname.split('/').at(-1).split(';').map(v=>v.split(',').map(Number));
  if(url.pathname.startsWith('/table/')){
    const distances=coords.map(a=>coords.map(b=>Math.round(Math.hypot(a[0]-b[0],a[1]-b[1])*100000)));
    return Response.json({code:'Ok',distances,durations:distances.map(row=>row.map(m=>m/10))});
  }
  return Response.json({code:'Ok',routes:[{distance:1200,duration:120,geometry:{type:'LineString',coordinates:coords}}]});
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
  const compartment=truck.compartments[0];
  const registerBay=(bay,status)=>call('/api/vehicles',driver,{id:vehicleId,vehicle:{...truck,compartments:[bay]}},status);
  await registerBay({...compartment,lengthM:1},400);
  await registerBay({...compartment,lengthM:5,widthM:1,heightM:1},400);
  await registerBay({...compartment,lengthM:1,widthM:.9,heightM:.8},200);
  await call('/api/notices',driver,trip);await call('/api/notices',neighbor,order);
  // El mismo encuentro se ve desde ambos perfiles y queda una sola vez al recargar.
  for(const who of [driver,neighbor,neighbor]){
    await call('/api/notices',who);
    const feed=(await call('/api/bookings',who)).notifications;
    assert.equal(feed.filter(n=>n.kind==='match').length,1);
    assert.equal(feed[0].label,who===driver?trip.detail:order.detail);
  }
  assert.deepEqual((await call('/api/bookings',third)).notifications,[]);
  await call('/api/admin',driver,null,403);
  await call('/api/admin',driver,{...demoPolicy,fuelPrices:{gasoil:1200},minimum:100},200,env.LOGISTICS_ADMIN_TOKEN);
  // Un peso central de 30 kg cabría en el viaje; su máximo confirmado de 52 kg no cabe.
  const bulky={...order,id:crypto.randomUUID(),estimate:{kg:52,lengthM:.8}};
  await call('/api/notices',third,bulky,400);
  await call('/api/notices',third,{...bulky,estimateConfirmed:true,estimate:{kg:29}},400);
  await call('/api/notices',third,{...bulky,estimateConfirmed:true});
  const tooLong={...order,id:crypto.randomUUID(),lengthM:1.2};
  await call('/api/notices',third,tooLong);
  const denied=await cmd(third,{trip:trip.id,shipment:tooLong.id,action:'consultar'},400);
  assert.match(denied.error,/no cabe/);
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
  async function rescheduleStep(who,action,extra={}){
    changeBoard=await cmd(who,{id:booking,version:changeBoard.deals.find(d=>d.id===booking).version,action,...extra});
  }
  await rescheduleStep(driver,'confirmar',{acceptRestrictions:true});
  await rescheduleStep(driver,'incidencia',{cause:'Camino cortado'});
  await rescheduleStep(driver,'reprogramar',{trip:alternative.id});
  await rescheduleStep(third,'aceptar reprogramación',{waitMinutes:20});
  assert.ok(changeBoard.deals.some(d=>d.id===booking&&d.state==='liberado'));
  assert.ok(changeBoard.deals.some(d=>d.trip===alternative.id&&d.state==='pendiente de confirmación'));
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
  console.log('Worker completo: oferta, acuerdo, confirmación, capacidad, plazos, código, liquidación, historial privado y administración verificados.');
}finally{globalThis.fetch=originalFetch;Date.now=originalNow;sqlite.close();}
