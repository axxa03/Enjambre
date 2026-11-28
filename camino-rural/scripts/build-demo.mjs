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
const armstrong=JSON.parse(read('public/armstrong.json').replace(/^\uFEFF/,''));
const armstrongEconomics=JSON.parse(read('worker/armstrong-economics.json'));
const html=versioned('public/demo.html'), js=read('public/demo.js');
// Bundle the same assets for local Node and the hosted Worker, without exposing env to browsers.
mkdirSync('dist/server',{recursive:true});mkdirSync('dist/.openai',{recursive:true});
copyFileSync('.openai/hosting.json','dist/.openai/hosting.json');
writeFileSync('dist/server/index.js',['vehicle-presets','cargo','calendar','detours','planner','tariffs','bookings','trip-plan','combinations','manage','admin','community-geometry','community'].map(name=>read('worker/'+name+'.mjs').replace(/^import .*?;\r?\n/gm,'')).join('\n')+'\n'+read('worker/geography.mjs')+'\n'+read('worker/routes.mjs')+'\n'+read('worker/vehicles.mjs').replace(/^import .*?;\r?\n/gm,'')+'\n'+read('worker/chat-history.mjs')+'\n'+read('worker/notices.mjs').replace(/^import .*?;\r?\n/gm,'')+'\n'+read('worker/groq.mjs').replace(/^import .*?;\r?\n/gm,'')+'\nconst html='+JSON.stringify(html)+';\nconst js='+JSON.stringify(js)+`;
export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path==='/map-tiles.js'){
   // Sólo se publican los dos valores que el navegador necesita para pedir teselas.
   // La atribución se escapa porque Leaflet admite HTML en ese campo.
   const template=env.MAP_TILE_URL;
   const label=env.MAP_TILE_ATTRIBUTION?.trim();
   const custom=typeof template==='string'&&/^https:\\/\\//i.test(template)&&label&&['{z}','{x}','{y}'].every(key=>template.includes(key));
   const tiles=custom?{url:template,attribution:label.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[c])}:
     {url:'https://tile.openstreetmap.org/{z}/{x}/{y}.png',attribution:'© OpenStreetMap contributors'};
   return new Response('globalThis.roadTileLayer = leaflet => leaflet.tileLayer('+JSON.stringify(tiles.url)+', {maxZoom:19,attribution:'+JSON.stringify(tiles.attribution)+'});',
     {headers:{'content-type':'text/javascript; charset=utf-8','cache-control':'no-cache'}});
 }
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
 if(path.startsWith('/api/admin/economics/')||path==='/api/admin/economics.js'){
   if(!isLogisticsAdmin(request,env))return bookingError('Se requiere acceso administrativo.',403);
   const headers={'Cache-Control':'no-store'};
   const sample=${JSON.stringify({...armstrong,economics:armstrongEconomics})};
   if(path==='/api/admin/economics.js'&&request.method==='GET')return new Response(${JSON.stringify(read('worker/vehicle-presets.mjs')+read('worker/trip-economics-ui.mjs').replace(/^import .*?;\r?\n/gm,''))},{headers:{...headers,'content-type':'text/javascript; charset=utf-8'}});
   if(path==='/api/admin/economics/trip'){
     const response=await combinationsApi(request,env,true);
     response.headers.set('Cache-Control','no-store');
     return response;
   }
   if(path.endsWith('/sample')&&request.method==='GET')return Response.json(sample,{headers});
   if(path.endsWith('/quote')&&request.method==='POST'){
     await ensureBookings(env.DB);
     const policy=await currentPolicy(env.DB);
     try{return Response.json(quoteArmstrongScenario(sample.economics,await request.json(),policy),{headers});}
     catch(error){return bookingError(error.message);}
   }
   return new Response('No encontrado',{status:404});
 }

 if(path==='/api/address')return addressSearch(request,env);
 if(path==='/api/route')return roadRoute(request,env);
 if(path==='/api/vehicles')return vehicles(request,env);
 if(path==='/api/vehicles/capacity')return vehicles(request,env,true);
 if(path==='/api/notices')return notices(request,env);
 if(path==='/api/notices/preview-offers')return notices(request,env,true);
 if(path==='/api/history'||path==='/api/chat')return recordedChat(request,env,path);
 if(path==='/api/preview'||path==='/api/voz')return groq(request,env,path);
 if(path==='/')return new Response(html,{headers:{'content-type':'text/html; charset=utf-8'}});
 if(path==='/armstrong.json')return Response.json(${JSON.stringify(armstrong)});
 if(path==='/context-map.js')return new Response(${JSON.stringify(read('public/context-map.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/armstrong-activity.js')return new Response(${JSON.stringify(read('public/armstrong-activity.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/home-alerts.js')return new Response(${JSON.stringify(read('public/home-alerts.js'))},{headers:{'content-type':'text/javascript; charset=utf-8'}});
 if(path==='/demo.js')return new Response(js,{headers:{'content-type':'text/javascript; charset=utf-8'}});
 return new Response('No encontrado',{status:404});
}};`);



