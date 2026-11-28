import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

// Exercise the actual button handlers while controlling when the transcription arrives.
const elements = {};
const element = id => elements[id] ??= {value:'',dataset:{}};
let recorder, finishRequest, elapsed=0, timer;
class Recorder {
  constructor(stream,options){ recorder=this; this.mimeType='audio/webm'; assert.equal(options.audioBitsPerSecond,64000); }
  start(){this.state='recording';}
  stop(){this.state='inactive'; this.finished=this.onstop();}
}
vm.runInNewContext(readFileSync('public/demo.js','utf8'),{
  sessionStorage:{getItem:()=>null,setItem(){}},localStorage:{getItem:()=>null,setItem(){}},crypto,window:{},
  document:{getElementById:element,addEventListener(){}},setInterval(){},MediaRecorder:Recorder,Blob,FormData,
  navigator:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[]})}},
  // Reloj simulado: verifica minutos de grabación sin esperar tiempo real.
  setTimeout:(callback,delay)=>(timer={callback,at:elapsed+delay}),clearTimeout:()=>{timer=null;}, fetch:()=>new Promise(resolve=>{finishRequest=resolve;})
});
function advance(milliseconds){elapsed+=milliseconds;if(timer&&elapsed>=timer.at)timer.callback();}
await element('mic').onclick();
advance(60000);assert.equal(recorder.state,'recording','No debe cortar al minuto');
advance(120000);assert.equal(recorder.state,'recording','Debe permitir tres minutos');
advance(419999);assert.equal(recorder.state,'recording','Debe permitir más de tres minutos');
advance(1);assert.equal(recorder.state,'inactive','Debe cortar a los diez minutos');
finishRequest({ok:true,json:async()=>({text:'Audio largo'})});
await recorder.finished;
assert.equal(element('draft').value,'Audio largo');
async function dictate(initial,edited,transcript,expected){
  element('draft').value=initial;
  await element('mic').onclick();
  await element('mic').onclick();
  element('draft').value=edited;
  finishRequest({ok:true,json:async()=>({text:transcript})});
  await recorder.finished;
  assert.equal(element('draft').value,expected);
}
await dictate('Mañana viajo','Mañana viajo a Armstrong','a las tres','Mañana viajo a Armstrong a las tres');
await dictate('','','Voy al pueblo','Voy al pueblo');
await dictate('Voy al pueblo ','Voy al pueblo ',' en camioneta ','Voy al pueblo en camioneta');
console.log('Dictado: duración hasta 10 minutos, corte, borrador, edición pendiente y separadores verificados.');
