import assert from 'node:assert/strict';
import {groq} from '../worker/groq.mjs';

// Exercise actual request routing without consuming provider quota. In particular,
// high reasoning may exhaust its budget without ever producing a final answer.
const originalFetch=globalThis.fetch;
const primary='qwen/qwen3.8-27b', fallback='openai/gpt-oss-120b';
const request=()=>new Request('https://demo/api/chat',{method:'POST',body:JSON.stringify([{role:'user',content:'Hola',model:'untrusted-ui-metadata'}])});
const completion=(text,finish_reason='stop')=>Response.json({choices:[{message:{content:text},finish_reason}]});
async function run(responses,path='/api/chat'){
  const calls=[];
  globalThis.fetch=async(url,options)=>{
    // Workers throws before sending a request with redirect: 'error'.
    if(options.redirect!=='manual')throw new TypeError('Unsupported redirect mode');
    calls.push(JSON.parse(options.body));
    const next=responses.shift();if(next instanceof Error)throw next;return next;
  };
  const response=await groq(request(),{GROQ_API_KEY:'test'},path);
  return {status:response.status,data:await response.json(),calls};
}
try{
  let result=await run([completion('Hola')]);
  assert.equal(result.data.model,primary);assert.equal(result.calls.length,1);
  assert.equal(result.calls[0].reasoning_effort,'high');
  assert.equal(result.calls[0].reasoning_format,'hidden');
  assert.equal(result.calls[0].messages.at(-1).model,undefined);
  const rules=result.calls[0].messages[0].content;
  assert.match(rules,/turno de 20 minutos.*acuerdo de ambas partes/);
  assert.match(rules,/x2 dentro del corredor de 2 km.*x4 fuera/);
  assert.match(rules,/entregar y retomar el recorrido cuesta x3/);
  assert.match(rules,/urgencia de la demo es Normal/);
  assert.doesNotMatch(rules,/siguen pendientes/);
  const preview=await run([completion('{}')],'/api/preview');
  const extraction=preview.calls[0].messages[0].content;
  for(const prompt of [rules,extraction]){
    assert.match(prompt,/salida y el destino personal del viajante/);
    assert.match(prompt,/retiro y la entrega del objeto/);
  }
  assert.match(extraction,/restrictions:\[\],equipment:\[\],excludedCargo:\[\]/);
  for(const failure of [Response.redirect('https://other.example/',307),new Response('',{status:429}),new Response('',{status:503}),new Response('',{status:404}),completion(''),completion('incompleta','length'),new Error('timeout')]){
    result=await run([failure,completion('Respuesta de respaldo')]);
    assert.equal(result.status,200);assert.equal(result.data.model,fallback);
    assert.deepEqual(result.calls.map(c=>c.model),[primary,fallback]);
    assert.equal(result.calls[1].reasoning_effort,'high');
  }
  result=await run([new Response('',{status:401})]);
  assert.equal(result.status,502);assert.equal(result.calls.length,1);
  result=await run([new Response('',{status:429}),new Response('',{status:429})]);
  assert.equal(result.status,502);assert.equal(result.calls.length,2);
  assert.equal(result.data.model,undefined);
  const env={GROQ_API_KEY:'default',AI_CHAT_BASE_URL:'https://chat.example/v1/',AI_CHAT_API_KEY:'chat-test',AI_CHAT_MODEL:'texto',
    AI_AUDIO_BASE_URL:'https://voice.example/v1',AI_AUDIO_API_KEY:'voice-test',AI_AUDIO_MODEL:'dictado'};
  const calls=[];
  globalThis.fetch=async(url,options)=>{
    calls.push({url,...options});
    return options.body instanceof FormData?Response.json({text:'Armstrong'}):completion('Hola');
  };
  const custom=await (await groq(request(),env,'/api/chat')).json();
  assert.equal(custom.model,'texto');assert.equal(custom.reasoning_effort,undefined);
  assert.equal(calls[0].url,'https://chat.example/v1/chat/completions');
  assert.equal(calls[0].headers.Authorization,'Bearer chat-test');
  assert.equal(JSON.parse(calls[0].body).reasoning_format,undefined);
  const audio=new FormData();audio.append('file',new Blob(['test']),'dictado.webm');
  const resultAudio=await groq(new Request('https://demo/api/voz',{method:'POST',body:audio}),env,'/api/voz');
  assert.equal((await resultAudio.json()).model,'dictado');
  assert.equal(calls[1].url,'https://voice.example/v1/audio/transcriptions');
  assert.equal(calls[1].headers.Authorization,'Bearer voice-test');assert.equal(calls[1].body.get('model'),'dictado');
  for(const patch of [{AI_CHAT_API_KEY:''},{AI_CHAT_BASE_URL:'http://chat.example'},{AI_CHAT_MODEL:''}]){
    assert.equal((await groq(request(),{...env,...patch},'/api/chat')).status,503);
  }
  assert.equal(calls.length,2);
  console.log('Qwen high, fallback, atribución, truncamiento y errores verificados.');
}finally{globalThis.fetch=originalFetch;}
