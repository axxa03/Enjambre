import assert from 'node:assert/strict';
import {individualDistance,outsideMeters} from '../worker/detours.mjs';
import {transportQuote,quoteArmstrongScenario,demoPolicy,validatePolicy} from '../worker/tariffs.mjs';
import {addressSearch} from '../worker/routes.mjs';
import {compareTripCosts} from '../worker/trip-economics-ui.mjs';
import {readFileSync} from 'node:fs';

const trip={vehicle:{fuel:'gasoil',litersPer100Km:10,maxKg:1000,volumeM3:10},baseDistanceM:100000,baseGeometry:[[0,0],[1,0]]};
const order={kg:1,volume:.1};
// El complemento especifica una base de $10.000. Fijamos el combustible del
// caso a $1.000/L para que una actualización de la referencia de la demo no cambie ese escenario.
const rate=validatePolicy({...demoPolicy,fuelPrices:{gasoil:1000},fuelReferences:{
  gasoil:{scope:'ejemplo',source:'Caso de aceptación del complemento',manual:true}
}});
const quote=(inside,outside,delivery)=>transportQuote(trip,order,{originalMeters:100000,inside,outside,delivery},rate);
assert.equal(quote(10000,0,0).amount,12000);
assert.equal(quote(0,0,0).amount,10000);
assert.equal(quote(3000,1000,0).additional,1000);
assert.equal(quote(0,0,4000).additional,1200);
const custom=validatePolicy({...rate,baseMultiplier:1.1,zoneFactors:{inside:3,outside:5,delivery:2},loadConsumptionFactor:.2});
const configuredQuote=transportQuote(trip,{kg:500,volume:5},{originalMeters:100000,inside:10000,outside:0,delivery:0},custom);
assert.equal(configuredQuote.amount,14300);
// Un saldo total negativo aún puede ser una mejora frente al viaje personal.
const inputs={price:2506,consumption:[10,12,14],depreciation:100,soloKm:[30,0,0],orderKm:[30,0,10],income:12000};
const comparison=compareTripCosts(inputs);
assert.deepEqual(comparison.solo,{distance:30,liters:3,fuel:7518,wear:3000,cost:10518,revenue:0,balance:-10518});
assert.deepEqual(comparison.orders,{distance:40,liters:4.4,fuel:11026.4,wear:4000,cost:15026.4,revenue:12000,balance:-3026.4});
assert.equal(comparison.extraCost,4508.4);
assert.equal(comparison.improvement,7491.6);
assert.equal(compareTripCosts({...inputs,income:3000}).improvement,-1508.4);
const armstrong=JSON.parse(readFileSync(new URL('../public/armstrong.json',import.meta.url),'utf8'));
const original=armstrong.scenarios.door.base.distance;
const sample=JSON.parse(readFileSync(new URL('../worker/armstrong-economics.json',import.meta.url),'utf8'));
assert.equal(armstrong.economics,undefined);
const dirt=sample.unpavedMeters.solo;
const baseKm=[(original-dirt)/1000,0,dirt/1000];
const doorQuotes=quoteArmstrongScenario(sample,{...inputs,soloKm:baseKm,scenario:'door',fuel:'gasoil'},rate);
assert.deepEqual(doorQuotes.map(order=>order.amount),[20601.15,15686.62,12039.13]);
const pickupQuotes=quoteArmstrongScenario(sample,{...inputs,soloKm:baseKm,scenario:'neighbor',fuel:'gasoil'},rate);
assert.deepEqual(pickupQuotes.map(order=>order.amount),[20601.15,15686.62,10831.42]);
assert.equal(pickupQuotes[2].delivery,0);
const k=1/111195;
const road=(coords,m)=>({distance:m,duration:100,geometry:{type:'LineString',coordinates:coords}});
assert.ok(outsideMeters(road([[.2,2000*k],[.8,2000*k]],6000),trip.baseGeometry)<1e-8);
assert.ok(Math.abs(outsideMeters(road([[.2,500*k],[.2,2500*k],[.2,500*k]],4000),trip.baseGeometry)-1000)<1e-5);
const ref={source:'https://www.naftas.com.ar/',date:'2026-11-27',scope:'promedio nacional',manual:true};
const national=validatePolicy({...demoPolicy,fuelPrices:{gasoil:1500},fuelReferences:{gasoil:ref},perKg:10,perM3:100,occupationFee:1000,restrictionFees:{lona:20},surcharge:50});
const configured=transportQuote({...trip,vehicle:{...trip.vehicle,restrictions:['lona']}},order,{originalMeters:100000,inside:0,outside:0,delivery:0},national);
assert.equal(configured.amount,15100);
assert.equal(configured.fuelReference.scope,'promedio nacional');
const noDetour={originalMeters:100000,inside:0,outside:0,delivery:0};
const armstrongRef={region:'Armstrong',fuel:'gasoil',price:1800,source:'Referencia de prueba',date:'2026-11-28',bounds:[-33,-62,-32,-61]};
const regionalPolicy=validatePolicy({...rate,regionalFuelReferences:[
  armstrongRef,{...armstrongRef,price:2000,date:'2026-11-29'}
]});
const regionalQuote=(starts,tripStart=[-32.78,-61.6])=>transportQuote({...trip,starts,tripStart},order,noDetour,regionalPolicy);
// Las tres de la mañana UTC marcan el cambio de fecha en Armstrong.
assert.equal(regionalQuote(Date.parse('2026-11-29T02:59:59Z')).amount,18000);
assert.equal(regionalQuote(Date.parse('2026-11-29T03:00:00Z')).amount,20000);
assert.equal(regionalQuote(Date.parse('2026-11-29T03:00:00Z'),[-31,-61.6]).amount,10000);
assert.equal(regionalQuote(undefined).amount,10000);
assert.throws(()=>validatePolicy({...rate,regionalFuelReferences:[{...armstrongRef,date:'2026-11-31'}]}));
assert.throws(()=>validatePolicy({...rate,regionalFuelReferences:[{...armstrongRef,bounds:[-32,-62,-33,-61]}]}));
const floor=validatePolicy({...rate,minimum:11000});
const belowFloor=transportQuote({...trip,minimumFee:25000},order,noDetour,floor);
assert.equal(belowFloor.amount,11000);
assert.equal(belowFloor.base,10000);
assert.equal(transportQuote(trip,order,{...noDetour,inside:10000},floor).amount,12000);
assert.equal(transportQuote({...trip,vehicle:{...trip.vehicle,fuel:'otro'}},order,noDetour,floor).amount,null);
assert.throws(()=>validatePolicy({...national,fuelReferences:{gasoil:{...ref,date:'2026-02-30'}}}));
const saved=globalThis.fetch;
try{
  const stops=['Salida','Retiro · uno','Retiro · dos','Entrega','Destino personal'].map((label,i)=>({label,point:[0,i/4],orderId:i>0&&i<4?'pedido':undefined}));
  // El proveedor simula el mismo camino de retiro y una entrada/salida
  // adicional de cuatro kilómetros al atender la entrega.
  globalThis.fetch=async url=>{
    const full=url.pathname.split('/').at(-1).split(';').length===5;
    return Response.json({code:'Ok',routes:[road(trip.baseGeometry,full?108000:104000)]});
  };
  const d=await individualDistance(trip,{stops},{});
  assert.deepEqual(d,{originalMeters:100000,inside:4000,outside:0,delivery:4000});
  assert.equal(transportQuote(trip,order,d,rate).amount,12000);
  globalThis.fetch=async()=>new Response('',{status:503});
  await assert.rejects(()=>individualDistance(trip,{stops},{}),/caminos/);
  globalThis.fetch=async url=>{
    assert.equal(url.searchParams.get('q'),'Acceso rural');
    return Response.json([{lat:'-32',lon:'-61',display_name:'Acceso norte'},{lat:'-33',lon:'-60',display_name:'Acceso sur'}]);
  };
  const rows=await (await addressSearch(new Request('https://demo/api/address?q=Acceso%20rural'),{})).json();
  assert.deepEqual(rows.map(r=>r.point),[[-32,-61],[-33,-60]]);
}finally{globalThis.fetch=saved;}
console.log('Base, retiro con dos comercios, corredor inclusivo, cruce del límite, entrega, camino inviable y direcciones ambiguas verificados.');
