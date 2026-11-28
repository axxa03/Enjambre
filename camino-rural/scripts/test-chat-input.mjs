import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Cargar los handlers reales sin Leaflet ni servicios externos permite controlar
// la restauración y la respuesta pendiente, donde Enter podía duplicar envíos.
const elements={};
const makeElement=()=>({value:'',dataset:{},scrollIntoView(){},children:[],append(...children){this.children.push(...children);},replaceChildren(){this.children=[];},get childElementCount(){return this.children.length;},get textContent(){return this._text??this.children.map(c=>c.textContent).join('');},set textContent(value){this._text=value;}});
const element=id=>elements[id]??=makeElement();
let resolveChat, calls=0, profileHeader, previewHeader, pollRoads, showRoad=true;
let savedTrip;
const browser=vm.createContext({
  sessionStorage:{getItem:()=>null,setItem(){}},localStorage:{getItem:()=>null,setItem(){}},
  crypto,window:{},setInterval(callback,delay){if(delay===60000)pollRoads=callback;},
  document:{getElementById:element,createElement:makeElement,addEventListener(){}},
  fetch:async (url,options)=>{
    if(url==='/api/history')return {ok:true,json:async()=>({messages:[]})};
    if(url==='/api/notices'){
      if(options.method==='POST')savedTrip=JSON.parse(options.body);
      return {ok:true,json:async()=>({mine:[],matches:[]})};
    }
    if(url==='/api/community?mode=notifications')return {ok:true,json:async()=>({notifications:showRoad?[
      {alert:{id:'propio',subtype:'Inundación',status:'Vigente'},reasons:['Hubo aportes recientes a tu reporte.'],operations:[]}
    ]:[]})};
    if(url==='/api/vehicles'){
      profileHeader=options.headers['X-Notebook'];
      return {ok:true,json:async()=>({vehicles:[]})};
    }
    if(url==='/api/preview'){
      previewHeader=new Headers(options.headers).get('X-Notebook');
      return {ok:true,json:async()=>({text:'{"missing":"Falta el horario de regreso."}'})};
    }
    calls++;
    return new Promise(resolve=>{resolveChat=resolve;});
  }
});
vm.runInContext(readFileSync('public/demo.js','utf8'),browser);
element('list').replaceChildren=()=>{};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
await tick();
assert.equal(element('road-activity').hidden,false);
assert.match(element('road-activity-items').textContent,/aportes recientes/);
showRoad=false;
pollRoads();
await tick();
assert.equal(element('road-activity').hidden,true);
let prevented=0;
const press=options=>element('draft').onkeydown({key:'Enter',preventDefault(){prevented++;},...options});
element('draft').value='Necesito que me traigan un repuesto';
press({shiftKey:true});press({isComposing:true});
assert.equal(calls,0);
assert.equal(prevented,0);
press({});press({});
assert.equal(calls,1,'Enter no duplica la solicitud pendiente');
element('draft').value='Un segundo mensaje mientras espero';
resolveChat({ok:true,json:async()=>({text:'Entiendo: necesitás un traslado. ¿Dónde lo retiramos?',model:'openai/gpt-oss-120b'})});
await tick();
assert.equal(element('draft').value,'Un segundo mensaje mientras espero');
assert.equal(element('send').disabled,false);
assert.match(element('messages').textContent,/necesitás un traslado/);
assert.match(element('messages').textContent,/GPT-OSS 120B/,'La etiqueta identifica el fallback real');
element('draft').value='   ';
press({});assert.equal(calls,1);
element('draft').value='Ofrezco un viaje en la Hilux que está en mi perfil';
await element('preview').onclick();
// La revisión valida la capacidad contra el vehículo del mismo perfil.
assert.ok(profileHeader,'Se consultó el perfil al preparar la revisión');
assert.equal(previewHeader,profileHeader,'La revisión debe enviar el mismo perfil que la consulta de vehículos');

// El alta ya fue aceptada, pero la consulta secundaria de operaciones falla.
// El botón debe confirmar igual un viaje sin pedidos y cerrar la ficha.
browser.window.logisticsOperations={async refresh(){throw Error('Operaciones temporalmente indisponibles');}};
vm.runInContext("pending={kind:'oferta',id:'viaje-sin-pedidos'}",browser);
element('confirm-points').checked=true;
element('point-origin').value='Armstrong';
element('point-destination').value='Las Parejas';
element('profile-name').value='Demo';
await element('publish').onclick();
assert.equal(savedTrip.id,'viaje-sin-pedidos');
assert.match(element('summary').textContent,/Viaje publicado.*pedidos compatibles/i);
assert.equal(element('publish').hidden,true);
const html=readFileSync('public/demo.html','utf8');
assert.ok(html.indexOf('id="chat-title"')<html.indexOf('id="map"'));
console.log('Enter, composición, Shift+Enter, bloqueo de duplicados, borrador y orden chat/mapa verificados.');
