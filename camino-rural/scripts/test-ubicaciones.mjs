import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Se prueban los mismos handlers que usa el navegador. El GPS responde a
// demanda para cubrir permisos, correcciones manuales y callbacks tardíos.
const elements=new Map(), values=new Map(), requests=[];
const el=id=>{
  if(!elements.has(id))elements.set(id,{value:'',dataset:{},textContent:'',scrollIntoView(){},append(){},replaceChildren(){},remove(){},setAttribute(){}});
  return elements.get(id);
};
const storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
const queue=[];
const notice={kind:'pedido',cargo:{safety:'ordinaria',category:'general',needs:[]},detail:'Caja',origin:'A',destination:'B',kg:2,quantity:1,lengthM:.3,widthM:.2,heightM:.15,start:'2099-01-01T08:00',end:'2099-01-01T09:00'};
const ctx={crypto,localStorage:storage,sessionStorage:storage,window:{},setInterval(){},
  document:{getElementById:el,createElement:()=>el(crypto.randomUUID()),addEventListener(){}},
  navigator:{geolocation:{getCurrentPosition:success=>queue.push(success)}},
  fetch:async(url,options={})=>{
    if(url==='/api/preview')return Response.json({text:JSON.stringify(notice)});
    if(url==='/api/vehicles')return Response.json({vehicles:[]});
    if(url==='/api/history')return Response.json({messages:[]});
    if(options.method==='POST')requests.push([url,JSON.parse(options.body)]);
    if(url==='/api/notices/preview-offers')return Response.json({offers:[],unverified:0,nextOffset:null});
    return Response.json({mine:[],matches:[]});
  }};
vm.runInNewContext(readFileSync('public/demo.js','utf8'),ctx);
await new Promise(resolve=>setImmediate(resolve));
el('draft').value='Quiero traer una caja';
await el('preview').onclick();
const fix=(latitude,longitude)=>({coords:{latitude,longitude,accuracy:8}});
el('gps-origin').onclick();queue.shift()(fix(-32,-61));
assert.equal(el('point-origin').value,'-32.000000, -61.000000');
assert.equal(el('point-destination').value,'');
el('confirm-points').checked=true;el('confirm-points').onchange();
assert.equal(el('publish').disabled,true);
el('gps-destination').onclick();queue.shift()(fix(-33,-62));
assert.equal(el('point-origin').value,'-32.000000, -61.000000');
assert.equal(el('point-destination').value,'-33.000000, -62.000000');
el('profile-name').value='Vecina';
el('confirm-points').checked=true;el('confirm-points').onchange();
assert.equal(el('publish').disabled,false);
await el('publish').onclick();
assert.deepEqual(requests.map(([url])=>url),['/api/notices/preview-offers','/api/notices']);
assert.deepEqual(requests[0][1].draft.coordinates,{origin:[-32,-61],destination:[-33,-62]});
assert.deepEqual(requests[1][1].coordinates,{origin:[-32,-61],destination:[-33,-62]});
assert.equal(storage.getItem('camino.alias'),'Vecina');
await el('preview').onclick();
assert.equal(el('profile-name').value,'Vecina');
el('gps-origin').onclick();
await el('preview').onclick();
queue.shift()(fix(0,0));
assert.equal(el('point-origin').value,'');
console.log('GPS independiente por extremo, confirmación, alias reutilizado y lectura tardía verificados.');
