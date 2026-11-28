import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Cargar los handlers reales sin Leaflet ni servicios externos permite controlar
// la restauración y la respuesta pendiente, donde Enter podía duplicar envíos.
const elements={};
const makeElement=()=>({value:'',dataset:{},children:[],append(child){this.children.push(child);},replaceChildren(){this.children=[];},get textContent(){return this._text??this.children.map(c=>c.textContent).join('');},set textContent(value){this._text=value;}});
const element=id=>elements[id]??=makeElement();
let resolveChat, calls=0;
vm.runInNewContext(readFileSync('public/demo.js','utf8'),{
  sessionStorage:{getItem:()=>null,setItem(){}},localStorage:{getItem:()=>null,setItem(){}},
  crypto,window:{},setInterval(){},
  document:{getElementById:element,createElement:makeElement,addEventListener(){}},
  fetch:async url=>{
    if(url==='/api/history')return {ok:true,json:async()=>({messages:[]})};
    if(url==='/api/notices')return {ok:true,json:async()=>({mine:[],matches:[]})};
    calls++;
    return new Promise(resolve=>{resolveChat=resolve;});
  }
});
element('list').replaceChildren=()=>{};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
await tick();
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
const html=readFileSync('public/demo.html','utf8');
assert.ok(html.indexOf('id="chat-title"')<html.indexOf('id="map"'));
console.log('Enter, composición, Shift+Enter, bloqueo de duplicados, borrador y orden chat/mapa verificados.');
