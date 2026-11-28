import assert from 'node:assert/strict';
import http from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import './build-demo.mjs';

// Cada ejecución arranca sin usuarios ni avisos. El servidor ejercita el Worker
// publicado y la misma interfaz SQL que usa la demo local.
process.env.CAMINO_DEMO_DB=':memory:';
const {DB}=await import('./demo-db.mjs');
const {default:worker}=await import('../dist/server/index.js');
const qa=createRequire(new URL('../.sites-runtime/browser-qa/bootstrap.cjs',import.meta.url));
const {chromium}=qa('playwright-core');
const leaflet=path.dirname(qa.resolve('leaflet'));
const env={DB,LOGISTICS_ADMIN_TOKEN:crypto.randomUUID(),AI_CHAT_BASE_URL:'https://ia.invalid',AI_CHAT_MODEL:'fixture',AI_CHAT_API_KEY:'local',OSRM_BASE_URL:'https://rutas.invalid'};
const common={origin:'A',destination:'B',start:'2099-01-10T10:00',end:'2099-01-10T12:00'};
const vehicle={type:'camioneta',brand:'Demo',model:'A',fuel:'gasoil',litersPer100Km:10,maxKg:60,volumeM3:3,lengthM:4,widthM:2,heightM:2,restrictions:[],compartments:[{name:'caja',maxKg:60,volumeM3:3}]};
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jh1sAAAAASUVORK5CYII=','base64');
// Sólo se simulan proveedores externos. Ningún endpoint de Camino Rural se intercepta.
globalThis.fetch=async(uri,opts)=>{
  const url=new URL(uri);
  if(url.hostname==='ia.invalid'){
    const messages=JSON.parse(opts.body).messages, prompt=messages.at(-1).content;
    let data;
    if(prompt==='Guardar camioneta')data={kind:'vehiculo',vehicle};
    else if(prompt==='Ofrecer viaje'){
      const context=messages.find(m=>m.content.startsWith('Mis fichas guardadas'));
      const [{id}]=JSON.parse(context.content.slice(context.content.indexOf('[')));
      data={...common,kind:'oferta',vehicleId:id,minimumFee:100,kg:50,detail:'Viaje QA',loads:[{name:'caja',available:true,kg:0,volumeM3:0}]};
    }else if(prompt==='Enviar caja')data={...common,kind:'pedido',detail:'Caja QA',quantity:1,kg:10,lengthM:.5,widthM:.4,heightM:.3,partiallyDeclared:true,cargo:{safety:'ordinaria',category:'general',needs:[]}};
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
const server=http.createServer(async(req,res)=>{
  try{
    const chunks=[];for await(const part of req)chunks.push(part);
    const result=await worker.fetch(new Request('http://localhost'+req.url,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined}),env);
    res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
  }catch(e){res.writeHead(500);res.end(e.message);}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
let browser;
const errors=[];
try{
  browser=await chromium.launch({channel:'chrome',executablePath:process.env.CHROME_BIN,headless:true});
  async function profile(width){
    const context=await browser.newContext({viewport:{width,height:840},permissions:['geolocation']});
    await context.route('https://**',async route=>{
      const url=new URL(route.request().url());
      if(url.hostname==='unpkg.com'&&url.pathname.startsWith('/leaflet@1.9.4/dist/')){
        return route.fulfill({path:path.join(leaflet,url.pathname.split('/dist/')[1])});
      }
      return route.fulfill({contentType:'image/png',body:pixel});
    });
    const page=await context.newPage();page.setDefaultTimeout(6000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(base);
    return page;
  }
  const driver=await profile(1100), neighbor=await profile(390);
  const click=(page,name)=>page.getByRole('button',{name,exact:true}).click();
  async function preview(page,prompt){
    await page.locator('#draft').fill(prompt);await page.locator('#preview').click();
    await page.locator('#publish').waitFor();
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
    }
    await page.locator('#confirm-points').check();await page.locator('#publish').click();
    await page.getByText(/Aviso guardado/).waitFor();
  }
  await publish(driver,'Ofrecer viaje','Viajante QA',[[-32,-61],[-32.1,-61]]);
  // El dueño puede corregir su viaje antes de abrir la negociación.
  // Recargar la página prueba la persistencia de la edición en el Worker.
  await driver.getByText(/Gestionar aviso · publicado/).click();
  await driver.getByLabel('Descripción',{exact:true}).fill('Viaje QA corregido');
  await click(driver,'Guardar cambios');
  await driver.locator('#list').getByText(/Viaje QA corregido/).first().waitFor();
  await driver.reload();
  await driver.locator('#list').getByText(/Viaje QA corregido/).first().waitFor();
  await publish(neighbor,'Enviar caja','Vecino QA',[[-32.02,-61.01],[-32.05,-61.02]]);
  await neighbor.getByText(/Responde el vecino antes de/).waitFor();
  await neighbor.getByLabel('Plazo de respuesta (minutos)').fill('20');
  await neighbor.getByLabel('Mi propuesta de transporte ($, opcional)').fill('300');
  await click(neighbor,'Enviar contraoferta');
  await neighbor.locator('#operations h3').filter({hasText:'negociación'}).waitFor();
  await driver.locator('#refresh').click();await click(driver,'Aceptar precio');
  await driver.getByLabel('Verifiqué el bulto, el encaje y las restricciones').check();
  await driver.getByLabel('Acepto transportar este contenido parcialmente declarado').check();
  await click(driver,'Confirmar traslado');
  await driver.locator('#operations h3').filter({hasText:'confirmado'}).waitFor();
  await driver.locator('#list').getByRole('button',{name:'Ver ruta y horarios actuales'}).click();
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
    assert.ok((await page.locator('body').innerText()).includes((await readFile('VERSION','utf8')).trim()));
  }
  await driver.goto(base+'/admin');await driver.locator('#key').fill(env.LOGISTICS_ADMIN_TOKEN);
  await click(driver,'Ingresar');await driver.locator('#panel').waitFor();
  assert.match(await driver.locator('#metrics').innerText(),/liquidadoSimulado · 300/);
  assert.deepEqual(errors,[]);console.log('OK: traslado completo en dos perfiles aislados de Chrome, escritorio y móvil.');
}finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
