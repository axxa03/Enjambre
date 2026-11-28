// Adapter for local demos. Hosted requests use Sites D1 with the same SQL.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdirSync} from 'node:fs';
mkdirSync('.sites-runtime',{recursive:true});
const sqlite=new DatabaseSync(process.env.CAMINO_DEMO_DB || '.sites-runtime/avisos.sqlite');
if(!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='notices'").get()){
  sqlite.exec(readFileSync('drizzle/0000_notices.sql','utf8'));
}
export const DB={async batch(statements){
  // No hacer await dentro de la transacción síncrona de SQLite: otra petición
  // local podría intercalarse; D1 ya provee esta atomicidad en su batch nativo.
  sqlite.exec('BEGIN');
  try{const result=statements.map(statement=>statement.run());sqlite.exec('COMMIT');return result;}
  catch(error){sqlite.exec('ROLLBACK');throw error;}
},prepare(sql){return {bind(...args){const q=sqlite.prepare(sql);return {all:()=>({results:q.all(...args)}),run:()=>q.run(...args)};}};}};

if(!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='chat_turns'").get()){
  sqlite.exec(readFileSync('drizzle/0001_chat_turns.sql','utf8'));
}
