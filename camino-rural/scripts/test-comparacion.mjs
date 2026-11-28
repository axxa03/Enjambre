import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

// Se ejercita el botón real, incluida la reordenación de las tarjetas y la
// imposibilidad de elegir una oferta cuyo camino dejó de ser verificable.
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};}
  append(...nodes){for(const n of nodes){
    if(n.parent)n.parent.children=n.parent.children.filter(child=>child!==n);
    n.parent=this;this.children.push(n);
  }}
  prepend(n){n.parent=this;this.children.unshift(n);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  get lastElementChild(){return this.children.at(-1);}
}
const node=tag=>new Element(tag);
const tasks=[];
const env={window:{},document:{createElement:node},localStorage:{getItem:()=>''},crypto,queueMicrotask:task=>tasks.push(task)};
const quotes=new Map([['costoso',180],['económico',110],['sin tarifa',null],['camino cerrado',false]]);
env.fetch=async(url,options)=>{
  const {trip}=JSON.parse(options.body),amount=quotes.get(trip);
  if(amount===false)return Response.json({error:'Camino no verificado'},{status:400});
  return Response.json({quote:{amount,condition:'Combustible pendiente'},durationMinutes:30,extraKm:2,
    deliveryAt:1800000000000,conditions:[],meetsMinimum:true});
};
vm.runInNewContext(readFileSync('public/operations.js','utf8'),env);
const {offer,compareOffers}=env.window.logisticsOperations;
const group=node('div'),actions=node('div'),candidates=[];
for(const id of quotes.keys()){
  const row=node('div');row.id=id;group.append(row);
  candidates.push(offer(row,{kind:'pedido',id:'pedido'},{id,jurisdictionMatches:1}));
}
compareOffers(actions,group,candidates);
await actions.children[0].onclick();
assert.deepEqual(group.children.map(e=>e.id),['económico','costoso','sin tarifa','camino cerrado']);
assert.match(group.children[0].lastElementChild.children[0].textContent,/2 de las otras 2/);
assert.equal(group.lastElementChild.lastElementChild.children.length,1);
assert.equal(group.lastElementChild.lastElementChild.children[0].textContent,'Camino no verificado');
quotes.set('camino cerrado',70);
await actions.children[0].onclick();
assert.equal(group.children[0].id,'camino cerrado');
// El chat dispara la misma comparación al montar el aviso, sin pulsar el
// botón. Simulamos que la tarjeta sigue visible al ejecutar la microtarea.
actions.isConnected=true;
quotes.set('costoso',50);
assert.equal(compareOffers(actions,group,candidates,{automatic:true}),true);
assert.equal(tasks.length,1);
await tasks[0]();
assert.equal(group.children[0].id,'costoso');
console.log('Comparación automática y manual con precio conocido o pendiente, error parcial y reintento verificados.');
