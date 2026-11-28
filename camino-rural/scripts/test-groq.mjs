import assert from 'node:assert/strict';
import {groq} from '../worker/groq.mjs';

// Exercise actual request routing without consuming provider quota. In particular,
// high reasoning may exhaust its budget without ever producing a final answer.
const originalFetch=globalThis.fetch;
const originalRandom=Math.random;
const primary='qwen/qwen3.8-27b', fallback='openai/gpt-oss-120b';
const request=()=>new Request('https://demo/api/chat',{method:'POST',headers:{'X-Notebook':'4be023fa-46d3-4228-9a1c-6e4d88dcafae'},body:JSON.stringify([{role:'user',content:'Hola',model:'untrusted-ui-metadata'}])});
const completion=(text,finish_reason='stop')=>Response.json({choices:[{message:{content:text},finish_reason}]});
const hilux={maxKg:600,volumeM3:2,compartments:[{name:'caja',maxKg:600,volumeM3:2}]};
const DB={prepare:()=>({bind:()=>({all:async()=>({results:[{profile:JSON.stringify(hilux)}]})})})};
async function run(responses,path='/api/chat',backup,third){
  const calls=[];
  globalThis.fetch=async(url,options)=>{
    // Workers throws before sending a request with redirect: 'error'.
    if(options.redirect!=='manual')throw new TypeError('Unsupported redirect mode');
    calls.push({...JSON.parse(options.body),authorization:options.headers.Authorization});
    const next=responses.shift();if(next instanceof Error)throw next;return next;
  };
  const response=await groq(request(),{DB,GROQ_API_KEY:'test',GROQ_API_KEY_BACKUP:backup,GROQ_API_KEY_BACKUP_2:third},path);
  return {status:response.status,data:await response.json(),calls};
}
try{
  Math.random=()=>0;
  const terra={AI_CODEX_BASE_URL:'https://bridge.example/v1',AI_CODEX_API_KEY:'test-bridge',AI_CODEX_MODEL:'codex-cli',GROQ_API_KEY:'test'};
  const providerCalls=[];
  let codexStatus=200;
  globalThis.fetch=async(url,options)=>{
    const bridge=url.startsWith('https://bridge.example/');
    providerCalls.push([bridge,options.headers.Authorization]);
    return bridge&&codexStatus!==200?new Response(null,{status:codexStatus}):completion('Respuesta de prueba');
  };
  let routed=await groq(request(),terra,'/api/chat');
  assert.equal((await routed.json()).model,'codex-cli');
  assert.deepEqual(providerCalls.splice(0),[[true,'Bearer test-bridge']]);
  codexStatus=410;
  routed=await groq(request(),terra,'/api/chat');
  assert.equal((await routed.json()).model,primary);
  assert.deepEqual(providerCalls.splice(0),[[true,'Bearer test-bridge'],[false,'Bearer test']]);
  const groqOnly=request();
  groqOnly.headers.set('X-Chat-Provider','groq');
  routed=await groq(groqOnly,terra,'/api/chat');
  assert.equal((await routed.json()).model,primary);
  assert.deepEqual(providerCalls,[[false,'Bearer test']]);
  providerCalls.length=0;
  globalThis.fetch=async url=>{
    const bridge=url.startsWith('https://bridge.example/');
    providerCalls.push(bridge);
    return bridge&&codexStatus!==200?new Response(null,{status:codexStatus}):completion('{"missing":"¿En qué vas?"}');
  };
  codexStatus=200;
  assert.equal((await (await groq(request(),terra,'/api/preview')).json()).model,'codex-cli');
  codexStatus=410;
  const previewFallback=await (await groq(request(),terra,'/api/preview')).json();
  assert.equal(previewFallback.model,primary);
  assert.match(previewFallback.codexFallback,/Venció/);
  assert.deepEqual(providerCalls,[true,true,false]);
  let result=await run([completion('Hola')]);
  assert.equal(result.data.model,primary);assert.equal(result.calls.length,1);
  assert.equal(result.calls[0].reasoning_effort,'high');
  assert.equal(result.calls[0].reasoning_format,'hidden');
  assert.equal(result.calls[0].messages.at(-1).model,undefined);
  const rules=result.calls[0].messages[0].content;
  assert.match(rules,/turno de 20 minutos.*acuerdo de ambas partes/);
  assert.match(rules,/importe final/);
  assert.doesNotMatch(rules,/x2|x4|x3/);
  assert.match(rules,/urgencia de la demo es Normal/);
  assert.doesNotMatch(rules,/siguen pendientes/);
  const preview=await run([completion('{"missing":"¿Cuánto pesa?"}')],'/api/preview');
  assert.equal(preview.data.reasoning_effort,'low');
  assert.deepEqual(preview.calls[0].response_format,{type:'json_object'});
  const recovered=await run([completion('Ficha truncada','length'),completion('{"missing":"¿Cuánto pesa?"}')],'/api/preview');
  assert.equal(recovered.data.model,fallback);
  assert.equal(recovered.calls[1].include_reasoning,false);
  assert.equal(recovered.calls[1].reasoning_format,undefined);
  const order={kind:'pedido',origin:'Armstrong',destination:'Los Aromos',start:'2099-01-01T14:00',end:'2099-01-01T18:00',detail:'Dos bolsas',kg:40,quantity:2,lengthM:0.55,widthM:0.35,heightM:0.15};
  const validOrder={...order,cargo:{safety:'ordinaria',category:'alimentos',needs:[]}};
  const flattened=await run([completion(JSON.stringify({...order,...validOrder.cargo}))],'/api/preview');
  assert.deepEqual(JSON.parse(flattened.data.text),validOrder);
  assert.equal(flattened.calls.length,1);
  const ordinary=await run([completion(JSON.stringify({...validOrder,pickups:[]}))],'/api/preview');
  assert.deepEqual(JSON.parse(ordinary.data.text),validOrder);
  const redundantStop={name:validOrder.origin,merchant:null,serviceMinutes:null,hours:null,hoursConfirmed:false};
  const repeatedOrigin=await run([completion(JSON.stringify({...validOrder,pickups:[redundantStop]}))],'/api/preview');
  assert.deepEqual(JSON.parse(repeatedOrigin.data.text),validOrder);
  const trip={...order,kind:'oferta',origin:'La Querencia',destination:'Armstrong',returnToStart:true,
    returnStart:'2099-01-01T16:00',vehicleId:'hilux',minimumFee:0,loads:[{name:'caja',available:true,kg:0,volumeM3:0}]};
  const samePoint=await run([completion(JSON.stringify({...trip,destination:trip.origin})),completion(JSON.stringify(trip))],'/api/preview');
  assert.equal(samePoint.data.model,fallback);
  assert.deepEqual(JSON.parse(samePoint.data.text),trip);
  const falseLoad={...trip,kg:600,loads:[{...trip.loads[0],kg:600,volumeM3:2}]};
  const capacity=await run([completion(JSON.stringify(falseLoad)),completion(JSON.stringify(trip))],'/api/preview');
  assert.equal(capacity.data.model,fallback);
  assert.deepEqual(JSON.parse(capacity.data.text),trip);
  const corrected=await run([completion(JSON.stringify(order)),completion(JSON.stringify(validOrder))],'/api/preview');
  assert.equal(corrected.data.model,fallback);
  assert.equal(corrected.data.reasoning_effort,'medium');
  assert.match(corrected.calls[1].messages[0].content,/Reintentá la extracción/);
  assert.deepEqual(JSON.parse(corrected.data.text),validOrder);
  const malformed=await run([completion('Viene en una caja'),completion('[]')],'/api/preview');
  assert.equal(malformed.status,502);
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
  for(const status of [401,403,429]){
    result=await run([new Response('',{status}),completion('{"missing":"¿Cuánto pesa?"}')],'/api/preview','backup-test');
    assert.equal(result.status,200);
    assert.deepEqual(result.calls.map(call=>[call.model,call.authorization]),[
      [primary,'Bearer test'],[primary,'Bearer backup-test'],
    ]);
  }
  result=await run([completion('Con principal')],'/api/chat','backup-test');
  assert.deepEqual(result.calls.map(call=>call.authorization),['Bearer test']);
  result=await run([new Response('',{status:429}),new Response('',{status:401}),completion('Tercera clave')],'/api/chat','backup-test','third-test');
  assert.equal(result.data.text,'Tercera clave');
  assert.deepEqual(result.calls.map(call=>call.authorization),['Bearer test','Bearer backup-test','Bearer third-test']);
  const quota=()=>new Response('',{status:429});
  result=await run([quota(),quota(),quota(),completion('Segundo modelo de la primera clave')],'/api/chat','backup-test');
  assert.equal(result.status,200);
  assert.deepEqual(result.calls.map(call=>[call.model,call.authorization]),[
    [primary,'Bearer test'],[primary,'Bearer backup-test'],
    [fallback,'Bearer backup-test'],[fallback,'Bearer test'],
  ]);
  Math.random=()=>0.5;
  result=await run([new Response('',{status:429}),new Response('',{status:401}),completion('Primera clave')],'/api/chat','backup-test','third-test');
  assert.equal(result.data.text,'Primera clave');
  assert.deepEqual(result.calls.map(call=>call.authorization),['Bearer backup-test','Bearer third-test','Bearer test']);
  Math.random=()=>0.9;
  result=await run([completion('Inicio con la tercera')],'/api/chat','backup-test','third-test');
  assert.deepEqual(result.calls.map(call=>call.authorization),['Bearer third-test']);
  Math.random=()=>0;
  const voiceCalls=[];
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'https://api.groq.com/openai/v1/audio/transcriptions');
    assert.equal(await options.body.get('file').text(),'voz de prueba');
    voiceCalls.push(options.headers.Authorization);
    return voiceCalls.length===1?new Response('',{status:429}):Response.json({text:'Armstrong'});
  };
  const voice=new FormData();
  voice.append('file',new Blob(['voz de prueba']),'voz.webm');
  const voiceResponse=await groq(new Request('https://demo/api/voz',{method:'POST',body:voice}),{GROQ_API_KEY:'test',GROQ_API_KEY_BACKUP:'backup-test'},'/api/voz');
  assert.equal((await voiceResponse.json()).text,'Armstrong');
  assert.deepEqual(voiceCalls,['Bearer test','Bearer backup-test']);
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
}finally{globalThis.fetch=originalFetch;Math.random=originalRandom;}
