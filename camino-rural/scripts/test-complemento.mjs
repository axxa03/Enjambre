import assert from 'node:assert/strict';
import {individualDistance,outsideMeters} from '../worker/detours.mjs';
import {transportQuote,demoPolicy,validatePolicy} from '../worker/tariffs.mjs';
import {addressSearch} from '../worker/routes.mjs';

const trip={vehicle:{fuel:'gasoil',litersPer100Km:10,maxKg:1000,volumeM3:10},baseDistanceM:100000,baseGeometry:[[0,0],[1,0]]};
const order={kg:1,volume:.1},rate=validatePolicy(demoPolicy);
const quote=(inside,outside,delivery)=>transportQuote(trip,order,{originalMeters:100000,inside,outside,delivery},rate);
assert.equal(quote(10000,0,0).amount,12000);
assert.equal(quote(0,0,0).amount,10000);
assert.equal(quote(3000,1000,0).additional,1000);
assert.equal(quote(0,0,4000).additional,1200);
const k=1/111195;
const road=(coords,m)=>({distance:m,duration:100,geometry:{type:'LineString',coordinates:coords}});
assert.ok(outsideMeters(road([[.2,2000*k],[.8,2000*k]],6000),trip.baseGeometry)<1e-8);
assert.ok(Math.abs(outsideMeters(road([[.2,500*k],[.2,2500*k],[.2,500*k]],4000),trip.baseGeometry)-1000)<1e-5);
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
