import './build-demo.mjs';
import {DB} from './demo-db.mjs';
import http from 'node:http';
const {default:worker}=await import('../dist/server/index.js');
const port=Number(process.env.CAMINO_DEMO_PORT??4187);
if(!Number.isInteger(port)||port<1||port>65535)throw Error('CAMINO_DEMO_PORT debe ser un puerto entre 1 y 65535.');
http.createServer(async(req,res)=>{
 try{
 const chunks=[];for await(const chunk of req)chunks.push(chunk);
 const body=chunks.length?Buffer.concat(chunks):undefined;
 const result=await worker.fetch(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers,body}),{...process.env,DB});
 res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
 }catch{res.writeHead(500);res.end('Error del servidor');}
}).listen(port,'127.0.0.1',()=>console.log('http://127.0.0.1:'+port));
