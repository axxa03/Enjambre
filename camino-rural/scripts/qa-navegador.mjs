import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import './build-demo.mjs';

// Cada ejecución arranca sin usuarios ni avisos. Chrome ejecuta el sitio real
// y las solicitudes se entregan al Worker compilado con el adaptador SQLite.
process.env.CAMINO_DEMO_DB=':memory:';
const {DB}=await import('./demo-db.mjs');
const {default:worker}=await import('../dist/server/index.js');
// Contrastamos el changelog con la versión del mismo Worker. VERSION puede
// cambiar en el espacio compartido mientras Chrome completa el recorrido.
const {version: testedVersion}=await (await worker.fetch(new Request('https://qa.invalid/api/version'),{DB})).json();
const qa=createRequire(process.env.CAMINO_QA_BOOTSTRAP??new URL('../.sites-runtime/browser-qa/bootstrap.cjs',import.meta.url));
const {chromium}=qa('playwright-core');
const leaflet=path.dirname(qa.resolve('leaflet'));
const env={DB,LOGISTICS_ADMIN_TOKEN:crypto.randomUUID(),AI_CHAT_BASE_URL:'https://ia.invalid',AI_CHAT_MODEL:'fixture',AI_CHAT_API_KEY:'local',AI_AUDIO_BASE_URL:'https://voz.invalid',AI_AUDIO_MODEL:'fixture',AI_AUDIO_API_KEY:'local',OSRM_BASE_URL:'https://rutas.invalid'};
const common={origin:'A',destination:'B',start:'2099-01-10T10:00',end:'2099-01-10T12:00'};
const vehicle={type:'camioneta',brand:'Demo',model:'A',fuel:'gasoil',litersPer100Km:10,maxKg:60,volumeM3:3,lengthM:4,widthM:2,heightM:2,restrictions:[],compartments:[{name:'caja',maxKg:60,volumeM3:3}]};
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=','base64');
// Los proveedores externos se simulan; cada endpoint de Enjambre Rural se ejecuta en el Worker.
globalThis.fetch=async(uri,opts)=>{
  const url=new URL(uri);
  if(url.hostname==='voz.invalid'){
    assert.equal(url.pathname,'/audio/transcriptions');
    const file=opts.body.get('file');
    assert.ok(file.size>0&&file.type.startsWith('audio/'));
    assert.equal(opts.body.get('language'),'es');
    return Response.json({text:'una caja'});
  }
  if(url.hostname==='ia.invalid'){
    const messages=JSON.parse(opts.body).messages, prompt=messages.findLast(message=>message.role==='user').content;
    if(prompt==='Viaje de prueba a Los Aromos'||prompt==='Pedido nuevo de El Molino'){
      if(prompt==='Pedido nuevo de El Molino')assert.equal(messages.length,2,'El chat nuevo debe enviar solo el prompt y el mensaje nuevo');
      return Response.json({choices:[{message:{content:'Recibido: '+prompt},finish_reason:'stop'}]});
    }
    const review=messages[0].content.includes('devolvé solo {"action":"review"}');
    if(review&&prompt==='Quiero avisar que el camino está inundado hoy')
      return Response.json({choices:[{message:{content:'{"action":"road_report"}'},finish_reason:'stop'}]});
    if(review&&['Guardar camioneta','Ofrecer viaje','Enviar caja','Revisar pedido incompleto'].includes(prompt))
      return Response.json({choices:[{message:{content:'{"action":"review"}'},finish_reason:'stop'}]});
    if(review&&prompt==='Buscá coincidencias para mis pedidos')
      return Response.json({choices:[{message:{content:'{"action":"matches","kind":"pedido"}'},finish_reason:'stop'}]});
    if(review&&prompt==='¿Qué pedidos tengo publicados?')
      return Response.json({choices:[{message:{content:'{"action":"notices","kind":"pedido"}'},finish_reason:'stop'}]});
    if(review&&prompt==='Combiná las solicitudes para mi viaje')
      return Response.json({choices:[{message:{content:'{"action":"combinations"}'},finish_reason:'stop'}]});
    let data;
    if(prompt==='Guardar camioneta')data={kind:'vehiculo',vehicle};
    else if(prompt==='Ofrecer viaje'){
      const context=messages.find(m=>m.content.startsWith('Mis fichas guardadas'));
      const [{id}]=JSON.parse(context.content.slice(context.content.indexOf('[')));
      // La ficha inicial declara ida. El recorrido de prueba agrega la vuelta desde el chat.
      data={...common,kind:'oferta',vehicleId:id,minimumFee:100,kg:50,detail:'Viaje QA',returnToStart:false,loads:[{name:'caja',available:true,kg:0,volumeM3:0}]};
    }else if(prompt==='Enviar caja')data={...common,kind:'pedido',detail:'Caja QA',quantity:1,kg:10,lengthM:.5,widthM:.4,heightM:.3,partiallyDeclared:true,cargo:{safety:'ordinaria',category:'general',needs:[]}};
    else if(prompt==='Revisar pedido incompleto')data={missing:'¿Cuánto pesa?'};
    else throw Error('Consulta inesperada');
    return Response.json({choices:[{message:{content:JSON.stringify(data)},finish_reason:'stop'}]});
  }
  if(url.hostname==='nominatim.openstreetmap.org')return Response.json([
    {display_name:'Acceso norte',lat:'-32.05',lon:'-61.02'},{display_name:'Acceso sur',lat:'-32.06',lon:'-61.03'}]);
  assert.equal(url.hostname,'rutas.invalid');
  const coords=url.pathname.split('/').at(-1).split(';').map(s=>s.split(',').map(Number));
  if(url.pathname.startsWith('/table/')){
    const distances=coords.map(a=>coords.map(b=>Math.round(Math.hypot(a[0]-b[0],a[1]-b[1])*100000)));
    return Response.json({code:'Ok',distances,durations:distances.map(row=>row.map(m=>m/10))});
  }
  return Response.json({code:'Ok',routes:[{distance:1200,duration:120,geometry:{type:'LineString',coordinates:coords}}]});
};
// localhost habilita GPS y micrófono en Chrome. Playwright entrega las
// solicitudes dentro del proceso de prueba, sin escuchar en un puerto.
const base='http://localhost';
const leafletCdn='https://unpkg.com/leaflet@1.9.4/dist/';
let browser;
const errors=[];
qa: try{
  browser=await chromium.launch({channel:'chrome',executablePath:process.env.CHROME_BIN,headless:true,args:['--use-fake-device-for-media-stream']});
  async function profile(width){
    const context=await browser.newContext({viewport:{width,height:840},permissions:['geolocation','microphone']});
    await context.route(base+'/**',async route=>{
      const request=route.request();
      const {pathname}=new URL(request.url());
      if(pathname.startsWith('/qa-leaflet/')){
        return route.fulfill({path:path.join(leaflet,pathname.slice('/qa-leaflet/'.length))});
      }
      const result=await worker.fetch(new Request(request.url(),{
        method:request.method(),headers:request.headers(),body:request.postDataBuffer()??undefined
      }),env);
      // Se usa la misma versión de Leaflet desde la instalación del test.
      // Así Chrome puede dibujar aunque la red bloquee el CDN de la demo.
      const body=['/','/caminos'].includes(pathname)?(await result.text()).replaceAll(leafletCdn,'/qa-leaflet/'):Buffer.from(await result.arrayBuffer());
      await route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body});
    });
    await context.route('https://**',route=>route.fulfill({contentType:'image/png',body:pixel}));
    const page=await context.newPage();page.setDefaultTimeout(6000);
    if(width===1100)await page.clock.install();
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base);
    assert.equal(await page.evaluate(()=>typeof window.L?.map),'function','Chrome debe cargar Leaflet para verificar los mapas');
    return page;
  }
  // La apertura automática tiene que mostrar la ficha o el dato que falta
  // sin un segundo clic ni desplazamiento manual, en escritorio y celular.
  for(const width of [390,1280]){
    const reviewPage=await profile(width);
    await reviewPage.locator('#chat-provider').selectOption('groq');
    for(const [prompt,result] of [['Enviar caja',/Caja QA/],['Revisar pedido incompleto',/¿Cuánto pesa?/]]){
      await reviewPage.locator('#draft').fill(prompt);
      await reviewPage.locator('#send').click();
      await reviewPage.locator('#summary').getByText(result).waitFor();
      await reviewPage.waitForFunction(()=>{
        const {top,bottom}=document.getElementById('summary').getBoundingClientRect();
        return top>=0&&bottom<=window.innerHeight;
      });
    }
    await reviewPage.context().close();
  }
  assert.deepEqual(errors,[]);
  console.log('Ficha automática y aclaración visibles en celular y computadora');

  if(process.argv.includes('--review-only'))break qa;

  const driver=await profile(1100), neighbor=await profile(390);
  const concept=neighbor.getByRole('link',{name:/Demo conceptual de AgroPool/});
  const agroPool='https://agropool-servicios-agricolas.acousticturtle5.chatgpt.site/';
  // La navegación se verifica en Chrome con una respuesta local. El destino
  // público se comprueba por separado, fuera del flujo simulado.
  await neighbor.context().route(agroPool,route=>route.fulfill({contentType:'text/html',body:'<title>AgroPool de prueba</title>'}));
  for(const width of [320,390,620,768,1440]){
    await neighbor.setViewportSize({width,height:840});
    const box=await concept.boundingBox();
    assert.ok(box&&box.x>=0&&box.x+box.width<=width&&box.height>=38);
    assert.ok(await neighbor.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
  await neighbor.setViewportSize({width:390,height:840});
  await neighbor.locator('#draft').fill('Borrador antes de abrir AgroPool');
  const [popup]=await Promise.all([neighbor.waitForEvent('popup'),concept.click()]);
  await popup.waitForURL(agroPool);
  assert.equal(await neighbor.locator('#draft').inputValue(),'Borrador antes de abrir AgroPool');
  await popup.close();
  await neighbor.locator('#draft').clear();
  await driver.locator('#route-example > summary').click();
  await driver.locator('#result[data-state=success]').waitFor();
  const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();
  const initialChat=await neighbor.locator('#chat-code').innerText();
  await neighbor.locator('#draft').fill('Viaje de prueba a Los Aromos');
  await click(neighbor,'Enviar mensaje');
  await neighbor.getByText(/Recibido: Viaje de prueba a Los Aromos/).waitFor();
  const notebookKey=await neighbor.evaluate(()=>localStorage.getItem('camino.notebook'));
  await neighbor.locator('#draft').fill('Borrador descartado');
  await Promise.all([neighbor.waitForEvent('load'),click(neighbor,'Nuevo chat')]);
  assert.notEqual(await neighbor.locator('#chat-code').innerText(),initialChat);
  assert.equal(await neighbor.locator('#draft').inputValue(),'');
  assert.equal(await neighbor.locator('#messages').innerText(),'');
  assert.equal(await neighbor.evaluate(()=>localStorage.getItem('camino.notebook')),notebookKey);
  await neighbor.locator('#draft').fill('Pedido nuevo de El Molino');
  await click(neighbor,'Enviar mensaje');
  await neighbor.getByText(/Recibido: Pedido nuevo de El Molino/).waitFor();
  const simulation=neighbor.locator('#armstrong-activity');
  await simulation.getByRole('button',{name:'Iniciar simulación'}).click();
  await simulation.getByRole('button',{name:'Pausar'}).click();
  const step=simulation.getByRole('button',{name:'Avanzar un paso'});
  while(await step.isEnabled())await step.click();
  assert.match(await simulation.getByRole('status').innerText(),/Finalizada/);
  assert.deepEqual(await simulation.locator('dd').allTextContents(),['1','1','1','1']);
  await simulation.getByText(/notificaci/i).first().waitFor();
  await simulation.getByRole('button',{name:'Reiniciar escenario'}).click();
  assert.match(await simulation.getByRole('status').innerText(),/Lista para iniciar/);
  assert.equal(await simulation.locator('li').count(),0);
  assert.deepEqual(await simulation.locator('dd').allTextContents(),['0','0','0','0']);
  assert.equal(await neighbor.locator('.trip-economics').count(),0);
  assert.equal((await worker.fetch(new Request(base+'/trip-economics.js'),env)).status,404);
  assert.equal((await worker.fetch(new Request(base+'/api/admin/economics/sample'),env)).status,403);
  const adminPage=await neighbor.context().newPage();
  await adminPage.goto(base+'/admin');
  await adminPage.locator('#key').fill(env.LOGISTICS_ADMIN_TOKEN);
  await adminPage.locator('#open').click();
  await adminPage.getByText('Simulador económico interno',{exact:true}).click();
  await adminPage.locator('#economics table').waitFor();
  await adminPage.close();
  const followResponse=await worker.fetch(new Request(base+'/api/community?mode=follows',{
    method:'POST',headers:{'X-Notebook':notebookKey},
    body:JSON.stringify({key:crypto.randomUUID(),geometry:{type:'Point',coordinates:[-61.6,-32.78]},radius:2,label:'Zona de prueba'})
  }),env);
  assert.ok(followResponse.ok);
  await neighbor.locator('#draft').fill('Quiero avisar que el camino está inundado hoy');
  await neighbor.locator('#send').click();
  const roads=neighbor.frameLocator('#chat-roads-frame');
  await roads.getByText(/Quiero avisar que el camino/).waitFor();
  await roads.getByRole('button',{name:'Ver zona en el mapa'}).click();
  await roads.locator('#map .leaflet-overlay-pane path').first().waitFor({state:'attached'});
  await roads.getByLabel('Zonas que seguís',{exact:true}).uncheck();
  assert.equal(await roads.locator('#map .leaflet-overlay-pane path').count(),0);
  await neighbor.locator('#close-chat-roads').click();
  assert.ok(await neighbor.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
  // Chrome genera el sonido: probamos MediaRecorder, multipart y la edición
  // del borrador sin activar el micrófono físico ni enviar audio a terceros.
  await neighbor.locator('#draft').fill('Quiero enviar');
  await click(neighbor,'Grabar audio');
  await neighbor.getByRole('button',{name:'Terminar grabación'}).waitFor();
  await new Promise(resolve=>setTimeout(resolve,500)); // Dar tiempo al codificador para producir audio.
  await click(neighbor,'Terminar grabación');
  await neighbor.getByText('Revisá el texto y presioná Enviar.').waitFor();
  assert.equal(await neighbor.locator('#draft').inputValue(),'Quiero enviar una caja');
  async function preview(page,prompt){
    await page.locator('#draft').fill(prompt);await page.locator('#send').click();
    await page.locator('#publish').waitFor().catch(async error=>{throw Error(prompt+' | '+await page.locator('#summary').textContent()+' | '+await page.locator('#feedback').textContent()+' | '+await page.locator('#messages').textContent(),{cause:error});});
  }
  await preview(driver,'Guardar camioneta');await driver.locator('#publish').click();
  await driver.getByText('Vehículo guardado en tu perfil.').waitFor();
  async function publish(page,prompt,alias,points){
    await preview(page,prompt);await page.locator('#profile-name').fill(alias);
    for(const [index,key] of ['origin','destination'].entries()){
      const [latitude,longitude]=points[index];
      await page.context().setGeolocation({latitude,longitude});
      await page.locator('#gps-'+key).click();
      await page.waitForFunction(({key,latitude})=>document.getElementById('point-'+key).value.includes(String(latitude)),{key,latitude});
    }
    if(prompt==='Enviar caja'){
      await page.locator('#pin-target').selectOption('destination');
      await page.locator('#address-query').fill('Tranquera de prueba');
      await click(page,'Buscar dirección');
      await page.getByRole('button',{name:'Acceso sur'}).waitFor();
      await click(page,'Acceso norte');
      await page.locator('#point-destination').fill('Tranquera verde frente al molino');
      await page.locator('#confirm-points').check();
      await page.reload();
      assert.equal(await page.locator('#profile-name').inputValue(),alias);
      assert.equal(await page.locator('#point-origin').inputValue(),'-32.020000, -61.010000');
      assert.equal(await page.locator('#point-destination').inputValue(),'Tranquera verde frente al molino');
      assert.equal(await page.locator('#confirm-points').isChecked(),false);
      assert.equal(await page.locator('#publish').isDisabled(),true);
      assert.match(await page.locator('#summary').innerText(),/Urgencia normal/);
      await click(page,'Consultar ofertas preliminares');
      await page.locator('#draft-offers li').first().waitFor();
      assert.match(await page.locator('#draft-offers').innerText(),/Estimaciones.*Publicá el pedido/);
      assert.equal(await page.locator('#publish').isDisabled(),true);
    }
    if(prompt==='Ofrecer viaje'){
      const summary=await page.locator('#summary').innerText();
      assert.match(summary,/Capacidad del vehículo: 60 kg y 3 m³/);
      assert.match(summary,/Espacio disponible: 60 kg y 3 m³/);
      await page.locator('#locations-role').filter({hasText:/Ruta base \(ida\)/}).waitFor();
      assert.equal(await page.locator('#notice-map .leaflet-overlay-pane path').count(),1);
      const outbound=points.map(([lat,lon])=>lon+','+lat).join(';');
      const returnPath=outbound+';'+points[0][1]+','+points[0][0];
      const routeRequest=page.waitForRequest(request=>new URL(request.url()).searchParams.get('points')===returnPath);
      await page.locator('#return-to-start').check();
      await routeRequest;
      await page.locator('#locations-role').filter({hasText:/Ruta base \(ida y vuelta\)/}).waitFor();
      await page.locator('#return-start').fill('2099-01-10T11:00');
      await page.reload();
      assert.ok(await page.locator('#return-to-start').isChecked());
      assert.equal(await page.locator('#return-start').inputValue(),'2099-01-10T11:00');
      await page.locator('#locations-role').filter({hasText:/Ruta base \(ida y vuelta\)/}).waitFor();
    }
    const post=page.waitForRequest(request=>request.method()==='POST'&&request.url()===base+'/api/notices');
    await page.locator('#confirm-points').check();await page.locator('#publish').click();
    await page.getByText(/Aviso publicado/).waitFor();
    const payload=(await post).postDataJSON();
    if(prompt==='Enviar caja')assert.deepEqual(payload.coordinates,{origin:points[0],destination:[-32.05,-61.02]});
  }
  await publish(driver,'Ofrecer viaje','Viajante QA',[[-32,-61],[-32.1,-61]]);
  await driver.locator('#trip-map > summary').click();
  await driver.locator('#my-activity').getByRole('button',{name:/^Viaje/}).first().click();
  assert.equal(await driver.evaluate(()=>document.activeElement?.matches('article[data-operation]')),true);
  await driver.locator('#trip-map').getByText('Retiros y entregas',{exact:true}).waitFor();
  const trips=driver.locator('#trip-map').getByLabel('Viajes',{exact:true});
  await trips.uncheck();
  assert.equal(await driver.locator('#trip-map .leaflet-overlay-pane path').count(),0);
  await trips.check();
  await driver.locator('#trip-map .leaflet-overlay-pane path').first().waitFor({state:'attached'});
  assert.equal(await neighbor.locator('#trip-map').isVisible(),false);
  // El dueño puede corregir su viaje antes de abrir la negociación.
  // Recargar la página prueba la persistencia de la edición en el Worker.
  await driver.getByText(/Gestionar aviso · publicado/).click();
  await driver.getByLabel('Descripción',{exact:true}).fill('Viaje QA corregido');
  await driver.getByLabel('Salida de regreso (Argentina)',{exact:true}).fill('2099-01-10T11:15');
  await click(driver,'Guardar cambios');
  await driver.locator('#list, #chat-matches').getByText(/Viaje QA corregido/).first().waitFor();
  await driver.reload();
  await driver.locator('#list, #chat-matches').getByText(/Viaje QA corregido/).first().waitFor();
  await driver.getByText(/Gestionar aviso · publicado/).click();
  assert.equal(await driver.getByLabel('Salida de regreso (Argentina)',{exact:true}).inputValue(),'2099-01-10T11:15');
  await publish(neighbor,'Enviar caja','Vecino QA',[[-32.02,-61.01],[-32.049,-61.019]]);
  // La primera página contiene 10, 15 y 45 kg. En la segunda, dos pedidos
  // livianos amplían la mejor combinación y el de 46 kg sólo cabe solo.
  for(const kg of [15,45,5,6,46]){
    const response=await worker.fetch(new Request(base+'/api/notices',{method:'POST',headers:{'X-Notebook':crypto.randomUUID()},
      body:JSON.stringify({...common,start:[5,6,46].includes(kg)?'2099-01-10T10:30':common.start,id:crypto.randomUUID(),alias:'Otro vecino QA',kind:'pedido',detail:'Caja adicional',
        quantity:1,kg,lengthM:.5,widthM:.4,heightM:.3,logisticsConfirmed:true,cargo:{safety:'ordinaria',category:'general',needs:[]},
        coordinates:{origin:[-32.02,-61.01],destination:[-32.05,-61.02]}})}),env);
    assert.equal(response.status,200,await response.text());
  }
  // Los perfiles son independientes. La persona que viaja recibe los
  // avisos posteriores a su publicación sin enviar otro mensaje.
  await driver.bringToFront();
  const draft=driver.locator('#draft');
  await draft.fill('Mensaje sin enviar durante la búsqueda automática');
  await driver.clock.fastForward(31000);
  await driver.locator('#chat-discoveries').getByText(/Encontré \d+ pedidos compatibles/).waitFor();
  await driver.locator('#chat-matches').getByText(/Viaje QA corregido/).first().waitFor();
  assert.equal(await draft.inputValue(),'Mensaje sin enviar durante la búsqueda automática');
  await draft.fill('');
  await driver.reload();
  await driver.locator('#chat-matches').getByText(/Viaje QA corregido/).first().waitFor();
  assert.equal(await driver.locator('#chat-discoveries').textContent(),'');
  // La confirmación de puntos de un viaje en borrador dispara
  // por sí sola la consulta vial y de capacidad sobre el pedido publicado.
  await preview(driver,'Ofrecer viaje');
  for(const [key,latitude] of [['origin',-32],['destination',-32.1]]){
    await driver.context().setGeolocation({latitude,longitude:-61});
    await driver.locator('#gps-'+key).click();
    await driver.waitForFunction(({key,latitude})=>document.getElementById('point-'+key).value.includes(String(latitude)),{key,latitude});
  }
  await driver.locator('#confirm-points').check();
  const draftOptions=driver.locator('#draft-offers');
  await draftOptions.getByText(/10 kg/).waitFor();
  await draftOptions.getByText(/45 kg/).waitFor();
  await draftOptions.getByText(/46 kg/).waitFor();
  await draftOptions.getByText('Combinaciones verificadas').waitFor();
  const four=await draftOptions.getByText(/^Pedidos \d+ \+ \d+ \+ \d+ \+ \d+ ·/).innerText();
  const indexes=four.match(/^Pedidos ([\d +]+)/)[1].trim().split(' + ').map(Number);
  const weights=(await draftOptions.locator('ol li').allTextContents()).map(text=>Number(text.match(/(\d+) kg/)[1]));
  assert.deepEqual(indexes.map(index=>weights[index-1]).sort((a,b)=>a-b),[5,6,10,15]);
  assert.equal(await draftOptions.locator('h4').count(),1,'Las páginas comparten una sola lista de propuestas');
  await driver.locator('#discard-preview').click();
  await driver.locator('#draft').fill('Combiná las solicitudes para mi viaje');
  await driver.locator('#send').click();
  // Esperar el turno evita leer la ficha previa mientras el chat la actualiza.
  await driver.waitForFunction(()=>!document.getElementById('send').disabled);
  const publishedOptions=driver.locator('#chat-matches .published-order-search');
  await publishedOptions.getByText(/^Pedidos \d+ \+ \d+ \+ \d+ \+ \d+ ·/).waitFor();
  await publishedOptions.getByText(/km del plan vigente/).first().waitFor();
  const tripId=await driver.evaluate(async()=>{
    const response=await fetch('/api/notices',{headers:{'X-Notebook':localStorage.getItem('camino.notebook')}});
    return (await response.json()).mine.find(notice=>notice.kind==='oferta').id;
  });
  const unauthorized=await worker.fetch(new Request(base+'/api/notices/preview-offers',{method:'POST',headers:{'X-Notebook':crypto.randomUUID()},
    body:JSON.stringify({tripId})}),env);
  assert.equal(unauthorized.status,404,'El agrupamiento de un viaje publicado sólo se consulta con su perfil');

  await neighbor.reload();
  assert.ok(await neighbor.locator('#publish').isHidden());
  await preview(neighbor,'Enviar caja');
  await neighbor.locator('#discard-preview').click();
  await neighbor.reload();
  assert.ok(await neighbor.locator('#publish').isHidden());
  assert.equal(await neighbor.locator('#chat #avisos').count(),1);
  assert.equal(await neighbor.getByRole('link',{name:'Mis avisos',exact:true}).count(),0);
  await neighbor.locator('#draft').fill('¿Qué pedidos tengo publicados?');
  await neighbor.locator('#send').click();
  await neighbor.locator('#messages').getByText(/Encontré un aviso de tu perfil/).waitFor();
  await neighbor.locator('#chat-matches').getByText(/Caja QA/).first().waitFor();
  await driver.locator('#draft').fill('¿Qué pedidos tengo publicados?');
  await driver.locator('#send').click();
  await driver.locator('#messages').getByText(/Todavía no hay avisos propios de ese tipo/).waitFor();
  await neighbor.locator('#draft').fill('Buscá coincidencias para mis pedidos');
  await neighbor.locator('#send').click();
  await neighbor.locator('#messages').getByText(/Encontré 1 coincidencia/).waitFor();
  await neighbor.locator('#chat-matches').getByText(/Responde el vecino antes de/).waitFor();
  // El historial conserva el contexto y las coincidencias se vuelven a
  // verificar en el chat tras recargar, antes de enviar la propuesta.
  await neighbor.reload();
  await neighbor.locator('#chat-matches').getByText(/Responde el vecino antes de/).waitFor();
  await neighbor.getByLabel('Plazo de respuesta (minutos)').fill('20');
  await neighbor.getByLabel('Mi propuesta de transporte ($, opcional)').fill('300');
  await click(neighbor,'Enviar contraoferta');
  await neighbor.locator('#operations h3').filter({hasText:'negociación'}).waitFor();
  await driver.locator('#draft').fill('Combiná las solicitudes para mi viaje');
  await driver.locator('#send').click();
  await driver.locator('#messages').getByText(/Estoy comprobando qué solicitudes/).last().waitFor();
  await driver.locator('#chat-matches').getByText(/Acordado/).first().waitFor();
  assert.equal(await driver.locator('#chat-matches .trip-economics').count(),0);
  await click(driver,'Aceptar precio');
  await driver.getByLabel('Verifiqué el bulto, el encaje y las restricciones').check();
  await driver.getByLabel('Acepto transportar este contenido parcialmente declarado').check();
  await click(driver,'Confirmar traslado');
  await driver.locator('#operations h3').filter({hasText:'confirmado'}).waitFor();
  await publishedOptions.getByText('Ingresos proyectados con los pedidos ya acordados y los nuevos compatibles.').waitFor();
  const availableLoad=await publishedOptions.locator('ol li').allTextContents();
  assert.deepEqual(availableLoad.map(text=>Number(text.match(/(\d+) kg/)[1])).sort((a,b)=>a-b),[5,6,15]);
  const tripPlanRequest=driver.waitForResponse(response=>response.url().startsWith(base+'/api/trip-plan?'));
  await driver.locator('#list, #chat-matches').getByRole('button',{name:'Ver ruta y horarios actuales'}).click();
  const tripPlanResponse=await tripPlanRequest;
  const tripPlan=await tripPlanResponse.json();
  assert.ok(tripPlanResponse.ok()&&tripPlan.geometry,JSON.stringify(tripPlan));
  await driver.locator('[data-route] .leaflet-overlay-pane path').first().waitFor({state:'attached'});
  await driver.locator('[data-route]').getByText(/Franja verde/).waitFor();
  await neighbor.locator('#refresh').click();
  const code=(await neighbor.getByText(/Código para recibir el pedido:/).innerText()).match(/\d{8}/)[0];
  assert.equal(await driver.getByText(/Código para recibir el pedido:/).count(),0);
  await click(driver,'Preparar retiro');
  await driver.getByLabel('Foto opcional').setInputFiles({name:'retiro.png',mimeType:'image/png',buffer:pixel});
  await click(driver,'Registrar retiro');await click(driver,'Iniciar traslado');
  await driver.getByLabel('Código de entrega').fill(code);await click(driver,'Confirmar entrega');
  await click(driver,'Finalizar y liquidar (demo)');
  for(const page of [driver,neighbor]){
    await page.reload();await page.locator('#operations h3').filter({hasText:'finalizado'}).waitFor();
    await page.getByText('Notificaciones e historial',{exact:true}).click();
    await click(page,'Ver foto');
    await page.waitForFunction(()=>document.querySelector('img[alt="Comprobante del traslado"]')?.naturalWidth>0);
    await page.getByRole('link',{name:'Ver changelog'}).click();
    assert.ok((await page.locator('body').innerText()).includes(testedVersion));
    const history=JSON.parse(await readFile('CHANGELOG.json','utf8'));
    const displayed=await page.locator('main li').allTextContents();
    assert.equal(displayed.length,history.flatMap(entry=>entry.changes).length);
    for(const entry of history)for(const change of entry.changes)assert.ok(displayed.includes(change));
  }
  await driver.goto(base+'/admin');await driver.locator('#key').fill(env.LOGISTICS_ADMIN_TOKEN);
  await click(driver,'Ingresar');await driver.locator('#panel').waitFor();
  assert.match(await driver.locator('#metrics').innerText(),/liquidadoSimulado · 300/);
  assert.deepEqual(errors,[]);console.log('OK: traslado completo en dos perfiles aislados de Chrome, escritorio y móvil.');
}finally{await browser?.close();}
