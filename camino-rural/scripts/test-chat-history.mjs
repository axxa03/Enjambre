import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import './build-demo.mjs';
const {default:worker}=await import('../dist/server/index.js');
const db=new DatabaseSync(':memory:');
db.exec(readFileSync('drizzle/0001_chat_turns.sql','utf8'));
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
