import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {notices} from '../worker/notices.mjs';
// El matcher debe seguir ofreciendo una preselección por localidad cuando
// el proveedor vial no responde. Este test no consume la API pública.
globalThis.fetch=async()=>new Response('',{status:503});
const db=new DatabaseSync(':memory:');
db.exec(readFileSync('drizzle/0000_notices.sql','utf8'));
const env={DB:{batch(statements){return statements.map(s=>s.run());},prepare(sql){return {bind(...args){const stmt=db.prepare(sql);return {run:()=>stmt.run(...args),all:()=>({results:stmt.all(...args)})};}};}}};
async function visit(owner,n){
  const r=await notices(new Request('http://demo/api/notices',{method:n?'POST':'GET',headers:{'X-Notebook':owner},body:n?JSON.stringify(n):undefined}),env);
  assert.equal(r.status,200);return r.json();
}
const driver=crypto.randomUUID(),neighbor=crypto.randomUUID();
const vehicleId=crypto.randomUUID();
const {vehicles,remainingCapacity}=await import('../worker/vehicles.mjs');
const vehicle={brand:'Marca',model:'Modelo',type:'camioneta',fuel:'gasoil',litersPer100Km:10,maxKg:60,volumeM3:2,lengthM:4,widthM:2,heightM:2,restrictions:[],compartments:[{name:'caja',maxKg:60,volumeM3:2}]};
const loads=[{name:'caja',available:true,kg:10,volumeM3:1}];
assert.deepEqual(remainingCapacity(vehicle,loads),{kg:50,volumeM3:1});
assert.deepEqual(remainingCapacity(vehicle,[{...loads[0],available:false}]),{kg:0,volumeM3:0});
assert.throws(()=>remainingCapacity(vehicle,[{...loads[0],kg:61}]));
assert.equal((await vehicles(new Request('http://demo/api/vehicles',{method:'POST',headers:{'X-Notebook':driver},body:JSON.stringify({id:vehicleId,vehicle})}),env)).status,200);
const offer={id:crypto.randomUUID(),coordinates:{origin:[-32,-61],destination:[-32.1,-61.1]},vehicleId,loads,minimumFee:0,alias:'Demo',logisticsConfirmed:true,kind:'oferta',origin:'Armstrong',destination:'Las Parejas',detail:'Camioneta',kg:40,start:'2099-03-01T14:00',end:'2099-03-01T17:00'};
const emptyBoard=await visit(driver,offer);
assert.deepEqual(emptyBoard.matches,[]);
assert.equal(emptyBoard.mine.find(n=>n.id===offer.id)?.phase,'publicado');
assert.ok((await visit(driver)).mine.some(n=>n.id===offer.id),'El viaje queda publicado antes de que exista un pedido.');
const order={...offer,id:crypto.randomUUID(),quantity:1,lengthM:1,widthM:1,heightM:1,kind:'pedido',cargo:{safety:'ordinaria',category:'general',needs:[]},origin:'Amstromg',detail:'Repuesto',kg:20};
assert.equal((await visit(neighbor,order)).matches.length,1);
assert.equal((await visit(driver)).matches.length,1);
assert.equal((await visit(neighbor,order)).mine.length,1);
assert.equal((await visit(crypto.randomUUID(),{...order,id:crypto.randomUUID(),kg:50})).matches.length,0);
console.log('Verificados cruce en ambos sentidos, capacidad e idempotencia.');

assert.equal((await visit(neighbor,{...order,id:crypto.randomUUID(),heightM:1.1})).matches.length,1,'Solo el primer pedido cabe por volumen');
async function denied(owner,notice){
  return (await notices(new Request('http://demo/api/notices',{method:'POST',headers:{'X-Notebook':owner},body:JSON.stringify(notice)}),env)).status;
}
assert.equal(await denied(neighbor,{...offer,id:crypto.randomUUID()}),400);
assert.equal(await denied(driver,{...offer,id:crypto.randomUUID(),kg:51}),400);
assert.equal(await denied(neighbor,{...order,logisticsConfirmed:false}),400);
assert.equal(await denied(neighbor,{...order,alias:' '}),400);
assert.equal((await visit(neighbor)).matches[0].alias,'Demo');

assert.equal(await denied(neighbor,{...order,id:crypto.randomUUID(),coordinates:null}),400);

// Las coincidencias entre jurisdicciones distintas continúan disponibles.
const nearby={...offer,id:crypto.randomUUID(),context:{originJurisdiction:'Córdoba',destinationJurisdiction:'Santa Fe'}};
await visit(driver,nearby);
const declared={...order,id:crypto.randomUUID(),coordinates:{...order.coordinates,home:[-31,-60]},homeReference:'Casa privada',context:{originJurisdiction:'cordoba',destinationJurisdiction:'Santa Fe',product:'Repuesto'}};
const ranked=(await visit(neighbor,declared)).matches.filter(m=>m.mine===declared.id);
const ownHome=(await visit(neighbor)).mine.find(n=>n.id===declared.id).neighborHome;
assert.deepEqual(ownHome,{point:[-31,-60],reference:'Casa privada'});
assert.ok(!JSON.stringify(await visit(driver)).includes('Casa privada'));
assert.equal(ranked[0].id,nearby.id);assert.equal(ranked[0].jurisdictionMatches,2);
assert.ok(ranked.some(m=>m.id===offer.id&&m.jurisdictionMatches===0));
const returnOrder={...order,id:crypto.randomUUID(),origin:'Las Parejas',destination:'Armstrong'};
assert.equal((await visit(neighbor,returnOrder)).matches.some(m=>m.mine===returnOrder.id),false);
const roundTrip={...offer,id:crypto.randomUUID(),returnToStart:true,returnStart:"2099-03-01T16:00"};
await visit(driver,roundTrip);
assert.equal((await visit(neighbor)).matches.some(m=>m.mine===returnOrder.id&&m.id===roundTrip.id),true);
assert.equal((await visit(crypto.randomUUID())).mine.length,0);

// Cargar el historial en SQL evita ejecutar 201 altas y consultas de rutas.
// El listado bajo prueba sigue pasando por el mismo endpoint que Mis avisos.
const copy=db.prepare('INSERT INTO notices SELECT ?,owner,kind,origin,destination,starts,ends,kg,detail FROM notices WHERE id=?');
const copyLoad=db.prepare('INSERT INTO notice_capacity SELECT ?,volume_m3,details FROM notice_capacity WHERE notice_id=?');
const collection=[];
for(let i=0;i<201;i++){
  const id=crypto.randomUUID();copy.run(id,order.id);copyLoad.run(id,order.id);collection.push(id);
}
const ownIds=new Set((await visit(neighbor)).mine.map(n=>n.id));
const visible=new Set((await visit(driver)).matches.filter(m=>m.mine===offer.id).map(m=>m.id));
assert.ok(collection.every(id=>ownIds.has(id)&&visible.has(id)),'Todos los pedidos compatibles deben seguir accesibles.');

// Una ventana de entrega todavía abierta no habilita confirmar un viaje
// cuando llegó la hora de su salida, incluso si vuelve más tarde.
const realNow=Date.now;
try{
  Date.now=()=>Date.parse(offer.start+':00-03:00');
  assert.deepEqual((await visit(driver)).matches,[]);
  assert.deepEqual((await visit(neighbor)).matches,[]);
}finally{Date.now=realNow;}
