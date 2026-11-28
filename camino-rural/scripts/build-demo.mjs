import {readFileSync,mkdirSync,writeFileSync,copyFileSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');
const version=read('VERSION').trim();
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error('VERSION debe tener tres componentes numéricos.');
const versioned=path=>read(path).replaceAll('{{VERSION}}',version);
const {renderChangelog}=await import('./changelog.mjs');
const changelog=renderChangelog(version);
// Embed the logo so the Worker and local runner serve the same asset without relying on Postimages.
const logo=readFileSync('public/enjambre-rural.png').toString('base64');
const inter=readFileSync('public/inter-latin.woff2').toString('base64');
const html=versioned('public/demo.html'), js=read('public/demo.js');
// Bundle the same assets for local Node and the hosted Worker, without exposing env to browsers.
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
writeFileSync('dist/server/index.js',['cargo','calendar','detours','planner','tariffs','bookings','trip-plan','combinations','manage','admin','community-geometry','community'].map(name=>read('worker/'+name+'.mjs').replace(/^import .*?;\r?\n/gm,'')).join('\n')+'\n'+read('worker/geography.mjs')+'\n'+read('worker/routes.mjs')+'\n'+read('worker/vehicles.mjs').replace(/^import .*?;\r?\n/gm,'')+'\n'+read('worker/chat-history.mjs')+'\n'+read('worker/notices.mjs').replace(/^import .*?;\r?\n/gm,'')+'\n'+read('worker/groq.mjs').replace(/^import .*?;\r?\n/gm,'')+'\nconst html='+JSON.stringify(html)+';\nconst js='+JSON.stringify(js)+`;
export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path==='/api/version')return Response.json({version:${JSON.stringify(version)}},{headers:{'Cache-Control':'no-store'}});
 if(path==='/enjambre-rural.png')return new Response(Uint8Array.from(atob(${JSON.stringify(logo)}),char=>char.charCodeAt(0)),{headers:{'content-type':'image/png'}});
 if(path==='/inter-latin.woff2')return new Response(Uint8Array.from(atob(${JSON.stringify(inter)}),char=>char.charCodeAt(0)),{headers:{'content-type':'font/woff2'}});
 if(path==='/theme.css')return new Response(${JSON.stringify(read('public/theme.css'))},{headers:{'content-type':'text/css; charset=utf-8'}});
 if(path==='/changelog')return new Response(${JSON.stringify(changelog)},{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-cache'}});
 if(path==='/admin')return new Response(${JSON.stringify(versioned('public/admin.html'))},{headers:{'content-type':'text/html; charset=utf-8'}});
 if(path==='/caminos')return new Response(${JSON.stringify(read('public/community.html'))},{headers:{'content-type':'text/html; charset=utf-8'}});
 if(path==='/admin/caminos')return new Response(${JSON.stringify(read('public/community-admin.html'))},{headers:{'content-type':'text/html; charset=utf-8'}});
 if(path==='/community.css')return new Response(${JSON.stringify(read('public/community.css'))},{headers:{'content-type':'text/css; charset=utf-8'}});
 if(path==='/community.js')return new Response(${JSON.stringify(read('public/community.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/community-admin.js')return new Response(${JSON.stringify(read('public/community-admin.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/api/community')return communityApi(request,env);
 if(path==='/api/admin')return adminApi(request,env);
 if(path==='/api/combinations')return combinationsApi(request,env);
 if(path==='/api/manage')return manageNotice(request,env);
 if(path==='/api/trip-plan')return tripPlanApi(request,env);
 if(path==='/api/bookings')return bookingApi(request,env);
 if(path==='/operations.js')return new Response(${JSON.stringify(read('public/operations.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/trip-economics.js')return new Response(${JSON.stringify(read('public/trip-economics.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/api/address')return addressSearch(request,env);
 if(path==='/api/route')return roadRoute(request,env);
 if(path==='/api/vehicles')return vehicles(request,env);
 if(path==='/api/vehicles/capacity')return vehicles(request,env,true);
 if(path==='/api/notices')return notices(request,env);
 if(path==='/api/notices/preview-offers')return notices(request,env,true);
 if(path==='/api/history'||path==='/api/chat')return recordedChat(request,env,path);
 if(path==='/api/preview'||path==='/api/voz')return groq(request,env,path);
 if(path==='/')return new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});
 if(path==='/armstrong.json')return Response.json(${JSON.stringify(JSON.parse(read('public/armstrong.json').replace(/^\\uFEFF/,'')))});
 if(path==='/demo.js')return new Response(js,{headers:{'content-type':'text/javascript; charset=utf-8'}});
 return new Response('No encontrado',{status:404});
}};`);



