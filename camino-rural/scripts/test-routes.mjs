import assert from 'node:assert/strict';
import {roadRoute,fuelCost} from '../worker/routes.mjs';
const query=points=>new Request('https://demo/api/route?points='+encodeURIComponent(points));
assert.equal(fuelCost(10,1200,7),840);
assert.equal(fuelCost(10,1200,0),0);
assert.throws(()=>fuelCost(10,undefined,7));
assert.equal((await roadRoute(query('190,45;2,1'),{})).status,400);
const original=globalThis.fetch;
try{
  globalThis.fetch=async url=>{
    assert.equal(url.hostname,'caminos.example');
    assert.equal(url.searchParams.get('radiuses'),'75;75');
    return Response.json({code:'Ok',routes:[{distance:760,duration:80,geometry:{type:'LineString',coordinates:[[1,2],[1,3]]}}]});
  };
  assert.equal((await (await roadRoute(query('1,2;1,3'),{OSRM_BASE_URL:'https://caminos.example'})).json()).route.distance,760);
  globalThis.fetch=async()=>{throw Error('Sin conexión');};
  assert.equal((await roadRoute(query('1,2;1,3'),{})).status,503);
}finally{globalThis.fetch=original;}
console.log('Proveedor de caminos, coordenadas, falla de servicio y combustible verificados.');

const {orderedCorridor}=await import('../worker/geography.mjs');
const line=[[-61,-32],[-60,-32]];
assert.equal(orderedCorridor(line,[-32,-60.8],[-32,-60.2],2),0);
assert.equal(orderedCorridor(line,[-32,-60.2],[-32,-60.8],2),null);
assert.equal(orderedCorridor([...line,line[0]],[-32,-60.2],[-32,-60.8],2),0);
assert.equal(orderedCorridor(line,[-32.1,-60.8],[-32,-60.2],2),null);
