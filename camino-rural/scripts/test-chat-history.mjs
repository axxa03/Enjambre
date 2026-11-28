import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import './build-demo.mjs';
const {default:worker}=await import('../dist/server/index.js');
const db=new DatabaseSync(':memory:');
db.exec(readFileSync('drizzle/0001_chat_turns.sql','utf8'));
db.exec(readFileSync('drizzle/0000_notices.sql','utf8'));
const env={GROQ_API_KEY:'test', DB:{prepare(sql){return {bind(...args){const stmt=db.prepare(sql); return {run:()=>stmt.run(...args),all:()=>({results:stmt.all(...args)})};}};}}};
const conversation=crypto.randomUUID(), owner=crypto.randomUUID();
function request(path,key,body){
  return worker.fetch(new Request('https://demo/api/'+path,{method:body?'POST':'GET',headers:{'X-Notebook':key,'X-Conversation':conversation},body:body&&JSON.stringify(body)}),env);
}
globalThis.fetch=async()=>Response.json({choices:[{message:{content:'¿Cuándo salís?'}}]});
assert.equal((await request('chat',owner,[{role:'user',content:'Voy a Las Parejas'}])).status,200);
assert.equal(db.prepare('SELECT model FROM chat_turns').get().model,'qwen/qwen3.8-27b');
let attempt=0;
globalThis.fetch=async()=>++attempt===1?new Response('',{status:429}):Response.json({choices:[{message:{content:'Respaldo'}}]});
assert.equal((await (await request('chat',owner,[{role:'user',content:'Voy mañana'}])).json()).model,'openai/gpt-oss-120b');
assert.equal((await (await request('history',owner)).json()).messages.at(-1).model,'openai/gpt-oss-120b');
globalThis.fetch=async()=>new Response('',{status:429});
assert.equal((await request('chat',owner,[{role:'user',content:'Mañana'}])).status,502);
assert.equal(db.prepare('SELECT count(*) AS n FROM chat_turns').get().n,3);
assert.equal((await (await request('history',owner)).json()).messages.length,4);
assert.deepEqual((await (await request('history',crypto.randomUUID())).json()).messages,[]);
console.log('Historial, aislamiento y registro de fallos verificados.');

// El proveedor solicita una búsqueda, pero solo las filas reales del servidor
// pueden aparecer como resultados. Excluir avisos propios, privados y vencidos.
const start=Date.parse('2099-03-01T14:00:00-03:00'),end=start+3*3600000;
const insert=db.prepare('INSERT INTO notices VALUES (?,?,?,?,?,?,?,?,?)');
insert.run(crypto.randomUUID(),crypto.randomUUID(),'pedido','los aromos','armstrong',start,end,20,'Referencia privada');
insert.run(crypto.randomUUID(),owner,'pedido','los aromos','armstrong',start,end,99,'Aviso propio');
insert.run(crypto.randomUUID(),crypto.randomUUID(),'pedido','los aromos','armstrong',start-86400000,end-86400000,88,'Aviso vencido');
const action={action:'search',kind:'oferta',origin:'Los Aromos',destination:'Armstrong',start:'2099-03-01T14:00',end:'2099-03-01T17:00'};
globalThis.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify(action)}}]});
const search=await (await request('chat',owner,[{role:'user',content:'Buscá pedidos para mi viaje'}])).json();
assert.match(search.text,/Encontré 1.*por localidad y horario/);
assert.match(search.text,/20 kg/);
assert.doesNotMatch(search.text,/99 kg|88 kg|Referencia privada/);
assert.equal(db.prepare('SELECT count(*) AS n FROM notices').get().n,3);
assert.equal((await (await request('history',owner)).json()).messages.at(-1).content,search.text);
globalThis.fetch=async()=>Response.json({choices:[{message:{content:'{"action":"review"}'}}]});
assert.equal((await (await request('chat',owner,[{role:'user',content:'Quiero revisar mi pedido'}])).json()).action,'review');

// Reproduce the GPT-OSS response shape observed with the Los Aromos request.
globalThis.fetch=async()=>Response.json({choices:[{message:{content:'¿Cuánto pesan las dos bolsas?\n\n```json\n{"product":"alimento balanceado"}\n```'}}]});
const bags=await (await request('chat',owner,[{role:'user',content:'Traeme dos bolsas de alimento desde Armstrong a Los Aromos'}])).json();
assert.equal(bags.text,'¿Cuánto pesan las dos bolsas?');
assert.equal((await (await request('history',owner)).json()).messages.at(-1).content,bags.text);
