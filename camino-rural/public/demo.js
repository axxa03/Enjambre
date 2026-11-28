const el = id => document.getElementById(id);
// La región anuncia el texto y toma su color del estado, incluso tras un reintento.
function setNotice(id, text, state = 'neutral') {
  const notice = el(id);
  notice.dataset.state = state;
  notice.textContent = text;
}
// Pins represent building clusters identified in the satellite image. Routed stops use separate road coordinates.
// Property names and requests are fictional. Keep coordinates/order aligned with armstrong.json.
const properties = [
  {name:'La Querencia · tu estancia', point:[-32.7352, -61.734389], order:null},
  {name:'Los Aromos', point:[-32.718011, -61.731428], order:'2 bolsas de alimento balanceado'},
  {name:'La Esperanza', point:[-32.753761, -61.702611], order:'Un repuesto para la sembradora'},
  {name:'El Molino · vecino cercano', point:[-32.736139, -61.724711], order:'Una caja de mercadería'}
];
const home=properties[0].point, town=[-32.781982,-61.601996];
// The town is always waypoint 1: compare complete round trips, never home-to-home alone.
const scenarios={
  door:{points:[home,town,properties[2].point,properties[1].point,properties[3].point,home],description:'Volvés de Armstrong, entregás en La Esperanza y Los Aromos, te desviás a El Molino y regresás a tu estancia.'},
  neighbor:{points:[home,town,properties[2].point,properties[1].point,home],description:'Entregás en La Esperanza y Los Aromos. El vecino de El Molino pasa por tu estancia a buscar la mercadería; su traslado no está incluido en estos kilómetros.'}
};
let scenario='door';
let points, revision = 0;
function setupMap() {
  const map = L.map('map');
  const streets=globalThis.roadTileLayer(L);
  const satellite=L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',{maxZoom:19,attribution:'Imágenes © Esri y colaboradores'}).addTo(map);
  L.control.layers({'Satélite':satellite,'Caminos':streets}).addTo(map);
  map.attributionControl.addAttribution('Recorrido © OpenStreetMap contributors');
  const pins = L.layerGroup().addTo(map), lines = L.layerGroup().addTo(map);
  function bindPropertyDetails(marker, property) {
    function card(showContact) {
      const content=document.createElement('div');
      const title=document.createElement('strong');
      title.textContent=property.name;
      const delivery=points.findIndex(point=>point[0]===property.point[0]&&point[1]===property.point[1]);
      const stop=!property.order?'Salida y regreso del ejemplo':
        delivery>=2&&delivery<points.length-1?'Entrega '+(delivery-1):
        scenario==='neighbor'&&property===properties[3]?'Retiro en La Querencia':'Fuera del recorrido actual';
      content.append(title,document.createElement('br'),stop);
      if(property.order)content.append(document.createElement('br'),'Pedido: '+property.order);
      if(showContact)content.append(document.createElement('br'),'WhatsApp: sin número asociado en esta demo.');
      return content;
    }
    // El cursor muestra una ficha breve. El toque y la pulsación larga abren el mismo globo,
    // así el contacto también es accesible con un clic normal o con teclado en los pines.
    marker.bindTooltip(()=>card(false),{className:'property-tooltip'});
    // Reservá espacio para los controles superiores y la atribución inferior en pantallas angostas.
    marker.bindPopup(()=>card(true),{
      maxWidth:240,
      autoPanPaddingTopLeft:[12,76],
      autoPanPaddingBottomRight:[12,44]
    });
    marker.on('popupopen',()=>marker.closeTooltip());
    marker.on('contextmenu',()=>marker.openPopup());
    return marker;
  }
  // Los puntos amarillos conservan la ficha aunque se mueva el pin del recorrido.
  const propertyMarkers=properties.map(property=>bindPropertyDetails(
    L.circleMarker(property.point,{radius:12,color:'var(--brand-green-hover)',fillColor:'var(--chart-2)',fillOpacity:1}).addTo(map),property));
  properties.forEach((property,index)=>{
    const item=document.createElement('li');
    const focus=document.createElement('button');
    focus.textContent=property.name;
    focus.onclick=()=>{
      map.setView(property.point,17);
      propertyMarkers[index].openPopup();
    };
    item.append(focus,' · '+(property.order?property.order:'Salís al pueblo y volvés a casa'));
    el('demo-orders').append(item);
  });
  function draw() {
    // Every edit invalidates both polylines and any response still in flight.
    revision++; pins.clearLayers(); lines.clearLayers();
    points.forEach((p,i) => {
      if(i===points.length-1&&JSON.stringify(p)===JSON.stringify(points[0]))return;
      const label=i===0?'Tu estancia · salida y regreso':i===1?'Armstrong · compras':i===points.length-1?'Regreso':'Entrega '+(i-1);
      // Leaflet cierra el globo anterior al abrir otro. Así funciona también al tocar o usar Enter.
      const property=properties.find(({point})=>point[0]===p[0]&&point[1]===p[1]);
      const marker=L.marker(p,{alt:property?property.name+' · '+label:label}).addTo(pins);
      if(property)bindPropertyDetails(marker,property);
      else marker.bindPopup(label);
    });
    setNotice('result','Calculá para comparar distancia y tiempo.','info');
  }
  function reset(){scenario=el('scenario').value;points=structuredClone(scenarios[scenario].points);el('scenario-detail').textContent=scenarios[scenario].description;map.fitBounds([...points,...properties.map(p=>p.point)],{padding:[40,40]});draw();}
  el('scenario').onchange=()=>{reset();el('calculate').click();};
  reset();
  // Sólo consultamos los recorridos capturados del ejemplo. El armado de un
  // recorrido personal se abre desde una ficha de viaje, con sus validaciones.
  let capture;
  const summary=r=>(r.distance/1000).toLocaleString('es-AR',{maximumFractionDigits:1})+' km · '+Math.round(r.duration/60)+' min de manejo';
  el('calculate').onclick=async()=>{
    const current=revision, stops=scenarios[scenario].points;
    setNotice('result','Cargando el recorrido de ejemplo…','loading');
    try{
      capture??=fetch('/armstrong.json').then(response=>{
        if(!response.ok)throw Error('Datos de ejemplo no disponibles.');
        return response.json();
      }).catch(error=>{capture=null;throw error;});
      const sample=(await capture).scenarios[scenario];
      if(JSON.stringify(sample.points)!==JSON.stringify(stops))throw Error('Datos de ejemplo desactualizados.');
      const {base,extra:full}=sample;
      if(current!==revision)return;
      lines.clearLayers();L.geoJSON(base.geometry,{style:{color:'var(--chart-5)',weight:8,dashArray:'8 8'}}).addTo(lines);
      const layer=L.geoJSON(full.geometry,{style:{color:'var(--chart-1)',weight:4}}).addTo(lines);
      map.fitBounds(layer.getBounds(),{padding:[28,28]});
      setNotice('result','Caminos rurales y calles de Armstrong · '+'Ida y vuelta sin entregas · '+summary(base)+' | Con entregas · '+summary(full)+' | Diferencia · '+summary({distance:full.distance-base.distance,duration:full.duration-base.duration})+' · Tiempo estimado. El tramo interno de cada campo queda fuera del cálculo.','success');
    }catch(e){if(current===revision)setNotice('result',e.message,'error');}
  };
  el('calculate').click();
}
if(el('armstrong-activity')?.addEventListener)void import('/armstrong-activity.js').then(({mountArmstrongActivity})=>mountArmstrongActivity(el('armstrong-activity'),window.L));
el('route-example')?.addEventListener?.('toggle',()=>{
  if(el('route-example').open&&window.L)setupMap();
},{once:true});
if(!window.L){setNotice('result','No se pudo cargar el mapa. Revisá tu conexión.','error');el('calculate').disabled=true;}
const history=[];
function openRoads(action,text='',alertId=''){
  const box=el('chat-roads'), frame=el('chat-roads-frame');
  const mode=action==='road_report'?'report':'context';
  box.hidden=false;
  // El formulario de caminos conserva sus validaciones, el mismo perfil y la
  // base comunitaria. El texto inicial viaja entre ventanas, nunca en la URL.
  frame.onload=()=>{
    frame.contentWindow.postMessage({type:'enjambre-road-intake',mode,text,alertId},location.origin);
    box.scrollIntoView({block:'nearest'});
  };
  frame.src='/caminos?in=chat';
}
el('my-roads').onclick=()=>openRoads('road_context');
el('report-road').onclick=()=>openRoads('road_report');
el('close-chat-roads').onclick=()=>{
  el('chat-roads').hidden=true;
  el('chat-roads-frame').src='about:blank';
  el('draft').focus();
};

async function ask(path,options){const r=await fetch('/api/'+path,options);const d=await r.json();if(!r.ok)throw Error(d.error);return path==='voz'?d.text:d;}
function renderChat(){
  const container=el('messages');container.replaceChildren();
  const names={'qwen/qwen3.8-27b':'Groq · Qwen 3.8 27B','openai/gpt-oss-120b':'Groq · GPT-OSS 120B','openai/gpt-oss-20b':'Groq · GPT-OSS 20B'};
  for(const message of history){
    const row=document.createElement('div');row.className=message.role==='user'?'chat-message chat-user':'chat-message';
    // Model output is untrusted text, never HTML. Metadata stays separate from
    // the conversation content so it cannot influence the next model response.
    const text=document.createElement('div');text.textContent=(message.role==='user'?'Vos · ':'Asistente · ')+message.content;row.append(text);
    // El historial puede traer turnos de proveedores retirados. Conservá sólo su texto.
    if(message.role==='assistant'&&Object.hasOwn(names,message.model)){
      const label=document.createElement('small');label.className='chat-model';
      label.textContent=names[message.model];row.append(label);
    }
    container.append(row);
  }
  container.scrollTop=container.scrollHeight;
}
el('send').onclick=async()=>{
  // El botón y Enter comparten este bloqueo: no enviar durante la restauración
  // del historial ni duplicar una solicitud mientras el servidor responde.
  if(el('send').disabled)return;
  const content=el('draft').value.trim();if(!content)return;
  el('send').disabled=true;setNotice('feedback','Consultando…','loading');
  try{
    const user={role:'user',content};
    const answer=await ask('chat',{method:'POST',headers:{...chatHeaders,'Content-Type':'application/json'},body:JSON.stringify([...(savedFleet?.length?[{role:'user',content:'Fichas de vehículos del perfil: '+JSON.stringify(savedFleet)}]:[]),...history,user].map(({role,content})=>({role,content})))});
    history.push(user,{role:'assistant',content:answer.text,model:answer.model});
    // Una respuesta tardía del chat tampoco debe borrar un nuevo dictado.
    if(el('draft').value.trim()===content){el('draft').value='';el('draft').oninput();}
    renderChat();
    // Una orden de revisión abre la ficha dentro de la conversación. Las
    // confirmaciones de puntos y publicación siguen siendo explícitas.
    if(answer.action==='road_report'||answer.action==='road_context')openRoads(answer.action,content);
    if(answer.action==='review')await reviewNotice([...history]);
    if(answer.action==='show_matches'){
      try{await loadBoard(undefined,{kind:answer.kind});setNotice('chat-match-status','');}
      catch(error){setNotice('chat-match-status',error.message,'error');}
    }
    el('messages').scrollTop=el('messages').scrollHeight;setNotice('feedback','','neutral');
  }catch(e){setNotice('feedback',e.message,'error');}finally{el('send').disabled=false;}
};
el('draft').onkeydown=event=>{
  // IME usa Enter para confirmar caracteres; Shift+Enter conserva el salto de línea.
  if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){
    event.preventDefault();
    el('send').onclick();
  }
};
// Diez minutos permiten relatos largos sin retener el micrófono indefinidamente.
// A 64 kb/s son ~4,8 MB: margen bajo los 8 MB aceptados por /api/voz.
// El navegador puede variar el bitrate; validar el Blob antes de enviarlo.
const recordingLimitMs=10*60*1000, recordingLimitBytes=8000000;
let rec;
el('mic').onclick=async()=>{
  if(rec?.state==='recording'){rec.stop();return;}
  el('mic').disabled=true;let stream;
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:true});rec=new MediaRecorder(stream,{audioBitsPerSecond:64000});
    const chunks=[];rec.ondataavailable=e=>chunks.push(e.data);
    const timer=setTimeout(()=>{if(rec.state==='recording')rec.stop();},recordingLimitMs);
    rec.onstop=async()=>{
      clearTimeout(timer);stream.getTracks().forEach(t=>t.stop());el('mic').disabled=true;el('mic').textContent='Grabar audio';setNotice('feedback','Transcribiendo…','loading');
      try{const form=new FormData();const ext=rec.mimeType.includes('mp4')?'mp4':rec.mimeType.includes('ogg')?'ogg':'webm';
        const audio=new Blob(chunks,{type:rec.mimeType});
        if(audio.size>recordingLimitBytes)throw Error('El audio supera los 8 MB. Grabá uno más corto.');
        form.append('file',audio,'voz.'+ext);
        const transcript=(await ask('voz',{method:'POST',body:form})).trim();
        // Leer después de esperar a Groq conserva las ediciones hechas durante la transcripción.
        const draft=el('draft');
        if(transcript){
          const separator=draft.value && !/\s$/.test(draft.value) ? ' ' : '';
          draft.value=draft.value+separator+transcript;draft.oninput();
        }
        setNotice('feedback','Revisá el texto y presioná Enviar.','success');}
      catch(e){setNotice('feedback',e.message,'error');}finally{el('mic').disabled=false;}
    };
    rec.start();el('mic').textContent='Terminar grabación';el('mic').disabled=false;setNotice('feedback','Grabando… Podés hablar hasta 10 minutos. Tocá Terminar grabación cuando quieras.','info');
  }catch{stream?.getTracks().forEach(t=>t.stop());el('mic').disabled=false;setNotice('feedback','Habilitá el micrófono desde HTTPS o localhost.','error');}
};

// Random per-browser capability. The server never lists private notices by a user-supplied name.
const notebook=localStorage.getItem('camino.notebook') || crypto.randomUUID();
localStorage.setItem('camino.notebook',notebook);
// Conservar la conversación previa de esta pestaña y permitir retomarla
// al volver a abrir el navegador, con la misma credencial privada de siempre.
const conversation=sessionStorage.getItem('camino.chat') || localStorage.getItem('camino.chat') || crypto.randomUUID();
localStorage.setItem('camino.chat',conversation);
sessionStorage.setItem('camino.chat',conversation);
const chatHeaders={'X-Notebook':notebook,'X-Conversation':conversation};
el('chat-code').textContent=conversation;
async function restoreChat(){
  el('send').disabled=true;
  try{
    const response=await fetch('/api/history',{headers:chatHeaders,cache:'no-store'});
    if(!response.ok)throw Error();
    const data=await response.json();
    history.push(...data.messages);
    renderChat();
  }catch{setNotice('feedback','No se pudo recuperar el historial. Recargá para reintentar.','error');}
  finally{el('send').disabled=false;}
}
restoreChat();
let pending=null;
const draftKey='camino.draft.'+conversation;
el('draft').value=localStorage.getItem(draftKey)||'';
el('draft').oninput=()=>localStorage.setItem(draftKey,el('draft').value);

const previewKey='camino.preview.v1.'+conversation;
const chatMatchKey='camino.match.'+conversation;
const discoveryKey='camino.discoveries.'+conversation;
el('new-chat').onclick=()=>{
  activeChatMatches=null;
  el('chat-matches').replaceChildren();
  setNotice('chat-match-status','');
  // Reload invalidates pending chat, dictation and preview callbacks together.
  // The notebook stays the same because it owns saved vehicles and notices.
  const next=crypto.randomUUID();
  localStorage.removeItem(draftKey);
  localStorage.removeItem(previewKey);
  localStorage.removeItem(chatMatchKey);
  localStorage.removeItem(discoveryKey);
  sessionStorage.setItem('camino.chat',next);
  localStorage.setItem('camino.chat',next);
  window.location.reload();
};
let previewSummary='';
let restoringPreview=false;
function previewFields(){
  const ids=['point-origin','point-destination','profile-name'];
  if(pending.kind==='pedido')ids.push('point-home');
  if(pending.kind==='oferta')ids.push('return-start');
  return ids;
}
function savePreview(){
  if(restoringPreview)return;
  // La ficha y sus coordenadas quedan en el navegador. No se guarda la
  // aceptación del usuario: después de recargar debe revisar y confirmar.
  try{
    if(!pending){localStorage.removeItem(previewKey);return;}
    const fields=pending.kind==='vehiculo'?{}:Object.fromEntries(previewFields().map(id=>[id,el(id).value]));
    localStorage.setItem(previewKey,JSON.stringify({data:pending,summary:previewSummary,fields,roundTrip:pending.kind==='oferta'&&el('return-to-start').checked}));
  }catch{/* La publicación sigue funcionando si el navegador impide guardar localmente. */}
}

function restorePreview(){
  restoringPreview=true;
  try{
    const saved=JSON.parse(localStorage.getItem(previewKey));
    if(!saved?.data?.id||!['pedido','oferta','vehiculo'].includes(saved.data.kind)||typeof saved.summary!=='string')return;
    pending=saved.data;
    previewSummary=saved.summary;
    const isVehicle=pending.kind==='vehiculo';
    if(!isVehicle){
      // Reconstruir los controles antes de colocar los puntos elegidos en la
      // sesión anterior. prepareEndpoints descarta las coordenadas del modelo.
      const coordinates=pending.coordinates;
      prepareEndpoints(pending);
      for(const id of previewFields())el(id).value=saved.fields[id]??'';
      if(pending.kind==='oferta'){
        el('return-to-start').checked=saved.roundTrip===true;
        el('return-to-start').onchange();
      }
      for(const [key,point] of Object.entries(coordinates??{}))setNoticePoint(key,...point);
      setNotice('location-status','');
    }
    setNotice('summary',previewSummary,'info');
    el('discard-preview').hidden=false;
    el('publish').textContent=isVehicle?'Guardar vehículo':'Publicar aviso';
    el('publish').disabled=!isVehicle;
    el('publish').hidden=false;
  }catch{
    pending=null;
    el('locations').hidden=true;el('publish').hidden=true;
  }finally{
    restoringPreview=false;
    if(!pending)savePreview();
  }
}

// La conversación conserva el criterio de búsqueda. Los avisos y las
// cotizaciones se vuelven a leer del servidor para reflejar su estado actual.
let activeChatMatches=null;
try{activeChatMatches=JSON.parse(localStorage.getItem(chatMatchKey));}catch{/* Se puede consultar de nuevo. */}
const noticeRows=new Map();
let automaticNoticeIds=new Set(),visibleMatchKeys=new Set(),boardRevision=0,boardLoading=false,watching=false;
let hasOpenNotices=false;
try{
  const snapshot=JSON.parse(localStorage.getItem(discoveryKey));
  automaticNoticeIds=new Set(snapshot?.notices??[]);
  visibleMatchKeys=new Set(snapshot?.matches??[]);
}catch{/* Una sesión nueva puede descubrir las coincidencias vigentes. */}
const matchKey=match=>match.mine+':'+match.id;

function rememberMatches(){
  try{localStorage.setItem(discoveryKey,JSON.stringify({notices:[...automaticNoticeIds],matches:[...visibleMatchKeys]}));}
  catch{/* La deduplicación sigue activa durante esta sesión. */}
}

function inChat(own,filter=activeChatMatches){
  return automaticNoticeIds.has(own.id)||Boolean(filter&&(!filter.id||own.id===filter.id)&&(!filter.kind||own.kind===filter.kind));
}

function announceMatches(matches){
  if(!matches.length)return;
  const orders=matches.filter(match=>match.kind==='pedido').length,offers=matches.length-orders;
  const labels=[];
  if(orders)labels.push(orders===1?'1 pedido compatible':orders+' pedidos compatibles');
  if(offers)labels.push(offers===1?'1 oferta compatible':offers+' ofertas compatibles');
  setNotice('chat-discoveries','Nuevas coincidencias preliminares. Encontré '+labels.join(' y ')+'.','info');
}

function renderNotice(own,matches,inChat){
  const row=document.createElement('article');row.className='notice-row';
  const title=document.createElement('h3'),status=document.createElement('span'),description=document.createElement('p');
  title.className='record-title';title.textContent=own.kind+' · '+own.origin+' → '+own.destination;
  status.className='badge';status.dataset.status=own.displayState;status.textContent=own.displayState;
  title.append(status);description.textContent=own.detail;row.append(title,description);
  if(own.endpoints){
    const labels=own.kind==='oferta'?['Salida del viaje','Destino personal']:['Retiro del objeto','Entrega del objeto'];
    description.append(' · '+labels[0]+': '+own.endpoints[0]+' · '+labels[1]+': '+own.endpoints[1]);
    if(own.roundTrip)description.append(' · Vuelve a la salida');
  }
  if(own.neighborHome)description.append(' · Tu ubicación de referencia: '+(own.neighborHome.reference||own.neighborHome.point.join(', ')));
  if(window.L&&own.points?.every(Boolean)){
    const details=document.createElement('details'),title=document.createElement('summary'),canvas=document.createElement('div');
    title.textContent=own.kind==='oferta'?'Ver mi recorrido previsto':'Ver retiro y entrega';
    canvas.className='inline-map';canvas.style.height='240px';details.append(title,canvas);row.append(details);
    let relevantRoads=[];
    let map,roadLayer;
    row.addEventListener('community-alerts',({detail:items})=>{
      relevantRoads=items;
      if(!roadLayer)return;
      roadLayer.clearLayers();
      for(const item of items)drawRoad(item);
    });
    function drawRoad(item){
      const label=document.createElement('button');
      label.type='button';
      label.textContent=item.alert.subtype+' · '+item.alert.severity;
      label.onclick=()=>openRoads('road_context','',item.alert.id);
      L.geoJSON(item.alert.geometry,{style:{color:'#9c3026',weight:6,dashArray:'7 5'},
        pointToLayer:(_,point)=>L.circleMarker(point,{radius:8,color:'#9c3026'})}).bindPopup(label).addTo(roadLayer);
    }
    details.ontoggle=()=>{
      if(!details.open)return;
      if(map){map.invalidateSize();return;}
      map=L.map(canvas);
      globalThis.roadTileLayer(L).addTo(map);
      const labels=own.kind==='oferta'?['Salida del viaje','Destino personal']:['Retiro del objeto','Entrega del objeto'];
      own.points.forEach((p,i)=>L.marker(p).addTo(map).bindTooltip(labels[i]));
      let bounds=L.latLngBounds(own.points);
      if(own.geometry){
        const route=window.logisticsOperations.baseCorridor(map,own.geometry,own.corridorRadiusKm);
        details.append('Franja verde: '+own.corridorRadiusKm+' km alrededor del recorrido previsto.');
        bounds=route.getBounds();
      }else if(own.kind==='oferta'){details.append('El proveedor aún no verificó el camino entre estos puntos.');}
      roadLayer=L.layerGroup().addTo(map);
      for(const item of relevantRoads)drawRoad(item);
      const label=document.createElement('label'),toggle=document.createElement('input');
      toggle.type='checkbox';toggle.checked=true;
      toggle.onchange=()=>toggle.checked?roadLayer.addTo(map):map.removeLayer(roadLayer);
      label.append(toggle,' Mostrar alertas de caminos');canvas.before(label);
      map.fitBounds(bounds,{padding:[20,20],maxZoom:16});
    };
  }
  window.logisticsOperations?.manageControl(row,own,()=>loadBoard(),{combine:Boolean(inChat)});
  if(own.kind==='oferta'&&own.points?.every(Boolean))window.logisticsOperations?.planControl(row,own.id);
  const group=document.createElement('div'),candidates=[];
  for(const match of matches){
    const info=document.createElement('div');info.className='match-row';
    const localTime=t=>new Date(t).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'});
    info.textContent='Coincidencia posible · '+match.kind+' · '+match.kg+' kg · '+(match.alias?match.alias+' · ':'')+localTime(match.starts)+' a '+localTime(match.ends);
    if(match.jurisdictionMatches)info.append(' · Coincide la jurisdicción en '+match.jurisdictionMatches+' de los dos extremos');
    if(match.corridorKm!=null)info.append(' · Retiro y entrega próximos a la ruta base');
    const candidate=window.logisticsOperations?.offer(info,own,match);
    if(candidate)candidates.push(candidate);
    group.append(info);
  }
  const ranked=window.logisticsOperations?.compareOffers(row,group,candidates,{automatic:Boolean(inChat)});
  if(matches.length)row.append(group);
  if(!matches.length&&own.displayState==='buscando pedidos')description.append(' · Sin coincidencias por ahora.');
  // Las cotizaciones y propuestas del chat usan los mismos controles y las
  // mismas comprobaciones de disponibilidad que el tablero.
  const destination=el(inChat?'chat-matches':'list');
  const previous=noticeRows.get(own.id);
  if(previous?.parentElement===destination)previous.replaceWith(row);
  else{previous?.remove();destination.append(row);}
  noticeRows.set(own.id,row);
  row.dataset.operation=own.id;
  // Los cambios de otros usuarios esperan si esta ficha tiene una edición
  // local. La siguiente operación explícita vuelve a leerla del servidor.
  row.addEventListener('input',()=>{row.dataset.edited='true';});
  if(inChat&&own.kind==='oferta'&&['publicado','preparado'].includes(own.phase)&&own.starts>Date.now())
    offerSearchControl(row,own,{published:true});
  if(ranked)return;
  // Se verifican los candidatos uno a uno para mostrar el precio o el
  // motivo de indisponibilidad sin bloquear la publicación del aviso.
  void (async()=>{
    for(const candidate of candidates){
      if(!row.isConnected)return;
      try{await candidate.consult();}catch(error){candidate.parent.lastElementChild.append(document.createTextNode(error.message));}
    }
  })();
}

async function readBoard(notice){
  const response=await fetch('/api/notices',{method:notice?'POST':'GET',headers:{'X-Notebook':notebook,'Content-Type':'application/json'},
    body:notice?JSON.stringify(notice):undefined,cache:'no-store'});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  return data;
}

async function loadBoard(notice,chatFilter=activeChatMatches,{resume=false}={}){
  const revision=++boardRevision;
  boardLoading=true;
  activeChatMatches=chatFilter;
  if(chatFilter){try{localStorage.setItem(chatMatchKey,JSON.stringify(chatFilter));}catch{/* La búsqueda sigue disponible en esta sesión. */}}
  try{
    const data=await readBoard(notice);
    if(revision!==boardRevision)return data;
    if(data.vehicles)savedFleet=data.vehicles;
    rememberOpenNotices(data.mine);
    el('avisos').hidden=!data.mine.length;
    if(resume){
      const newcomers=data.matches.filter(match=>!visibleMatchKeys.has(matchKey(match)));
      for(const match of newcomers)automaticNoticeIds.add(match.mine);
      announceMatches(newcomers);
    }
    visibleMatchKeys=new Set(data.matches.map(matchKey));
    rememberMatches();
    noticeRows.clear();
    el('chat-matches').replaceChildren();
    const list=el('list');list.replaceChildren();
    for(const own of data.mine)renderNotice(own,data.matches.filter(match=>match.mine===own.id),inChat(own,chatFilter));
    const tripMap=el('trip-map');
    const ownActive=data.mine.filter(own=>own.ends>Date.now()&&!['cancelado','finalizado'].includes(own.phase));
    const activity=el('my-activity-items');
    activity.replaceChildren();
    for(const own of ownActive){
      const entry=document.createElement('li'),button=document.createElement('button');
      button.type='button';
      const kind=own.kind==='oferta'?'Viaje':'Pedido';
      button.textContent=kind+' · '+own.origin+' → '+own.destination+' · '+own.displayState;
      // Una ficha puede moverse al chat tras encontrar una coincidencia.
      // Buscala al activar el acceso para enfocar la ubicación actual.
      button.onclick=()=>{
        const row=noticeRows.get(own.id);
        if(!row)return;
        row.tabIndex=-1;
        row.focus({preventScroll:true});
        row.scrollIntoView({block:'center'});
      };
      entry.append(button);
      activity.append(entry);
    }
    el('my-activity').hidden=!activity.childElementCount;
    tripMap.hidden=!window.L||!ownActive.some(own=>own.kind==='oferta'&&own.geometry?.length>1);
    // Las alertas de texto siguen disponibles si el navegador no carga Leaflet.
    refreshRoadActivity=()=>showRoadActivity(revision,ownActive,tripMap);
    void refreshRoadActivity().catch(()=>{});
    if(window.logisticsOperations){
      const operations=window.logisticsOperations.refresh(()=>loadBoard());
      // El POST ya guardó el aviso. Una falla al refrescar el seguimiento
      // no debe dejar la ficha abierta como si todavía faltara publicarla.
      if(notice)void operations.catch(()=>{});
      else await operations;
    }
    return data;
  }finally{if(revision===boardRevision)boardLoading=false;}
}

let refreshRoadActivity=async()=>{};
let roadRequest=0;
let lastRoadNotifications=[];
const renderedRoadAlerts=new WeakMap();
async function showRoadActivity(revision,ownActive,tripMap){
  const request=++roadRequest;
  // El mapa sigue disponible si la consulta de alertas falla.
  let notifications=lastRoadNotifications;
  try{
    const response=await fetch('/api/community?mode=notifications',{headers:{'X-Notebook':notebook},cache:'no-store'});
    if(response.ok)({notifications}=await response.json());
  }catch{/* Conservá la última vista si la consulta falla. */}
  if(revision!==boardRevision||request!==roadRequest)return;
  lastRoadNotifications=notifications;
  const activity=el('road-activity-items');
  // La bandeja ya aplica permisos y pertinencia geográfica en el servidor.
  // Mostramos las cinco novedades más recientes; el botón Mis alertas abre el resto.
  const recent=notifications.slice(0,5);
  const signature=JSON.stringify(recent);
  if(renderedRoadAlerts.get(activity)!==signature){
    activity.replaceChildren();
    renderedRoadAlerts.set(activity,signature);
    for(const item of recent){
      const row=document.createElement('li');
      const button=document.createElement('button');
      button.type='button';
      button.textContent=item.alert.subtype+' · '+item.alert.status;
      button.onclick=()=>openRoads('road_context','',item.alert.id);
      const reason=document.createElement('p');
      reason.textContent=item.reasons.join(' ');
      row.append(button,reason);
      activity.append(row);
    }
    el('road-activity').hidden=!activity.childElementCount;
  }
  if(!tripMap.hidden){
    const {showContextMap}=await import('/context-map.js');
    if(revision!==boardRevision||request!==roadRequest)return;
    showContextMap(tripMap,ownActive,notifications,window.L,id=>{
      noticeRows.get(id)?.scrollIntoView({block:'center'});
    },id=>openRoads('road_context','',id));
  }
  for(const [id,row] of noticeRows){
    const items=notifications.filter(item=>item.operations.includes(id));
    const signature=JSON.stringify(items);
    if(renderedRoadAlerts.get(row)===signature)continue;
    const previous=row.querySelector('.operation-road-alerts');
    if(previous)previous.remove();
    const group=document.createElement('div');
    group.className='operation-road-alerts';
    for(const item of items){
      const button=document.createElement('button');
      const distance=item.distanceKm==null?'':' · a '+item.distanceKm+' km aproximadamente';
      button.type='button';
      button.textContent=item.alert.subtype+' · '+item.alert.severity+' · '+item.alert.status+distance;
      button.title=item.reasons.join(' ');
      button.onclick=()=>openRoads('road_context','',item.alert.id);
      group.append(button);
    }
    if(items.length)row.append(group);
    row.dispatchEvent(new CustomEvent('community-alerts',{detail:items}));
    renderedRoadAlerts.set(row,signature);
  }
}

function rememberOpenNotices(notices){
  const now=Date.now();
  hasOpenNotices=notices.some(own=>(own.kind==='oferta'?own.starts:own.ends)>now&&['publicado','preparado'].includes(own.phase));
}

async function watchMatches(){
  if(document.hidden||watching||boardLoading||!hasOpenNotices)return;
  const revision=boardRevision;
  watching=true;
  try{
    const data=await readBoard();
    if(document.hidden||revision!==boardRevision)return;
    rememberOpenNotices(data.mine);
    const incoming=new Set(data.matches.map(matchKey)),changed=new Set();
    for(const key of incoming)if(!visibleMatchKeys.has(key))changed.add(key.split(':')[0]);
    for(const key of visibleMatchKeys)if(!incoming.has(key))changed.add(key.split(':')[0]);
    const newcomers=[];
    for(const own of data.mine){
      if(!changed.has(own.id))continue;
      const previous=noticeRows.get(own.id);
      const focused=document.activeElement;
      if(previous?.dataset.edited||(previous?.contains(focused)&&focused.matches('input,textarea,select')))continue;
      const matches=data.matches.filter(match=>match.mine===own.id);
      const added=matches.filter(match=>!visibleMatchKeys.has(matchKey(match)));
      if(added.length){automaticNoticeIds.add(own.id);newcomers.push(...added);}
      for(const key of visibleMatchKeys)if(key.startsWith(own.id+':'))visibleMatchKeys.delete(key);
      for(const match of matches)visibleMatchKeys.add(matchKey(match));
      renderNotice(own,matches,inChat(own));
    }
    if(changed.size)rememberMatches();
    announceMatches(newcomers);
  }catch{/* Una consulta en segundo plano fallida se reintenta en el próximo ciclo. */}
  finally{watching=false;}
}
let savedFleet=[];
async function fleetContext(messages){
  const response=await fetch('/api/vehicles',{headers:{'X-Notebook':notebook},cache:'no-store'});
  if(!response.ok)throw Error('No se pudieron consultar tus vehículos.');
  const {vehicles}=await response.json();
  savedFleet=vehicles||[];
  if(!savedFleet.length)return messages;
  return [{role:'user',content:'Mis fichas guardadas para referencia: '+JSON.stringify(vehicles)},...messages];
}
el('discard-preview').onclick=()=>{
  pending=null;savePreview();el('locations').hidden=true;el('publish').hidden=true;el('discard-preview').hidden=true;setNotice('summary','Vista previa cancelada. Podés corregir los datos en el chat.','info');
};
el('preview').onclick=()=>reviewNotice(el('draft').value.trim()
  ?[...history,{role:'user',content:el('draft').value.trim()}]:[...history]);
async function reviewNotice(messages){
  if(el('preview').disabled)return;
  pending=null;savePreview();el('locations').hidden=true;el('publish').hidden=true;el('discard-preview').hidden=true;
  if(!messages.length){setNotice('summary','Contá qué necesitás llevar o qué viaje ofrecés.','warning');return;}
  el('preview').disabled=true;
  setNotice('summary','Preparando vista previa…','loading');
  // La revisión debajo del chat debe quedar visible aunque el historial sea largo.
  el('summary').scrollIntoView({block:'start'});
  try{
    const answer=await ask('preview',{method:'POST',headers:{'X-Notebook':notebook,'Content-Type':'application/json'},body:JSON.stringify(await fleetContext(messages))});
    const data=JSON.parse(answer.text.replace(/^\s*```(?:json)?|```\s*$/g,''));
    if(data.missing){setNotice('summary',data.missing,'warning');return;}
    pending={...data,id:crypto.randomUUID()};
    // El modelo puede omitir datos aun cuando devuelve JSON bien formado.
    // Pedir una aclaración antes de presentar una ficha imposible de guardar.
    const hasGenericVehicle=['auto','pickup','truck'].includes(data.vehicleType)&&Number.isFinite(data.availableVolumeM3);
    const hasSavedVehicle=savedFleet.some(v=>v.id===data.vehicleId)&&Array.isArray(data.loads);
    if(data.kind==='oferta'&&(!Number.isFinite(data.minimumFee)||!(hasGenericVehicle||hasSavedVehicle)))throw Error('Indicá el tipo de vehículo, el espacio libre y el mínimo que querés recibir.');
    if(data.kind==='pedido'&&(!Number.isSafeInteger(data.quantity)||![data.lengthM,data.widthM,data.heightM].every(n=>Number.isFinite(n)&&n>0)))throw Error('Indicá la cantidad y el largo, ancho y alto por unidad.');

    if(data.kind==='pedido'&&(!data.cargo||data.cargo.safety!=='ordinaria'||!data.cargo.category||!Array.isArray(data.cargo.needs)))throw Error('Confirmá en el chat la categoría, si la carga es legal y no peligrosa y cómo debe transportarse.');
    if(data.kind==='vehiculo'){
      const v=data.vehicle;
      el('summary').textContent=[v.name,v.brand,v.model,v.type,v.year,v.fuel,v.litersPer100Km+' L/100 km',v.maxKg+' kg',v.volumeM3+' m³',
        [v.lengthM,v.widthM,v.heightM].join(' × ')+' m',...v.compartments.map(c=>c.name+' ('+c.maxKg+' kg, '+c.volumeM3+' m³'+(c.lengthM!=null?', interior '+[c.lengthM,c.widthM,c.heightM].join(' × ')+' m':'')+')'),...v.restrictions,...(v.equipment??[]),...(v.excludedCargo??[]).map(c=>'Excluye '+c)].filter(Boolean).join(' · ');
      previewSummary=el('summary').textContent;setNotice('summary',previewSummary,'info');savePreview();
      el('discard-preview').hidden=false;el('publish').textContent='Guardar vehículo';el('publish').disabled=false;el('publish').hidden=false;return;
    }
    el('publish').textContent='Publicar aviso';
    el('summary').textContent='Borrador de '+data.kind+' · '+data.origin+' → '+data.destination+' · '+data.detail+' · '+data.kg+' kg'+(data.kind==='oferta'?' ofrecidos':'')+' · '+data.start.replace('T',' ')+' a '+data.end.replace('T',' ')+' (Argentina)';
    if(data.kind==='oferta'){
      // El espacio libre depende también de la carga propia en los sectores
      // cerrados. Usamos la misma validación del servidor que al publicar.
      const response=await fetch('/api/vehicles/capacity',{method:'POST',headers:{'X-Notebook':notebook,'Content-Type':'application/json'},body:JSON.stringify({id:data.vehicleId,vehicleType:data.vehicleType,availableVolumeM3:data.availableVolumeM3,loads:data.loads,kg:data.kg})});
      const capacity=await response.json();
      if(!response.ok)throw Error(capacity.error||'No se pudo verificar la capacidad del vehículo.');
      const selected=savedFleet.find(v=>v.id===data.vehicleId)?.vehicle;
      el('summary').textContent+=' · '+({auto:'Auto',pickup:'Chata',truck:'Camión'}[data.vehicleType]||(selected?[selected.brand,selected.model].join(' '):'Vehículo sin identificar'))+' · Mínimo $'+data.minimumFee;
      const measure=new Intl.NumberFormat('es-AR',{maximumSignificantDigits:12});
      if(!data.vehicleType)el('summary').textContent+=' · Capacidad del vehículo: '+measure.format(capacity.maxKg)+' kg y '+measure.format(capacity.volumeM3)+' m³';
      el('summary').textContent+=' · Espacio disponible: '+measure.format(capacity.free.kg)+' kg y '+measure.format(capacity.free.volumeM3)+' m³';
      for(const c of data.loads||[])el('summary').textContent+=' · '+c.name+': '+c.kg+' kg y '+c.volumeM3+' m³ ocupados ('+(c.available?'habilitado':'cerrado')+')';
    }else{
      el('summary').textContent+=' · '+data.quantity+' unidad(es) de '+[data.lengthM,data.widthM,data.heightM].join(' × ')+' m · Urgencia normal';
    }
    if(data.kind==='pedido' && data.estimate!=null){
      const labels={kg:'Peso total (kg)',lengthM:'Largo (m)',widthM:'Ancho (m)',heightM:'Alto (m)'};
      const bounds=Object.entries(data.estimate);
      if(!bounds.length || bounds.some(([key,value])=>!Object.hasOwn(labels,key)||!Number.isFinite(value)||value<=data[key]))
        throw Error('Indicá un máximo con margen para cada dato estimado.');
      el('summary').textContent+=' · Estimaciones con margen para reservar espacio: '+bounds.map(([key,value])=>labels[key]+' de '+data[key]+' a '+value).join(', ');
    }
    if(data.kind==='pedido')el('summary').textContent+=' · Categoría: '+data.cargo.category+' · '+(data.cargo.needs.join(', ')||'Sin acondicionamiento especial')+(data.partiallyDeclared?' · Contenido parcialmente declarado':'');
    const contextLabels={originJurisdiction:'Jurisdicción de origen',destinationJurisdiction:'Jurisdicción de destino',flexibility:'Flexibilidad',requestType:'Tipo de pedido',product:'Producto',availability:'Disponibilidad'};
    for(const [key,value] of Object.entries(data.context??{}))if(contextLabels[key])el('summary').textContent+=' · '+contextLabels[key]+': '+value;
    prepareEndpoints(data);
    previewSummary=el('summary').textContent;setNotice('summary',previewSummary,'info');savePreview();
    el('discard-preview').hidden=false;el('publish').hidden=false;
  }catch(e){pending=null;el('locations').hidden=true;el('publish').hidden=true;el('discard-preview').hidden=true;setNotice('summary','No se pudo preparar el aviso. '+e.message,'error');}
  finally{el('preview').disabled=false;}
};
el('publish').onclick=async()=>{
  const draft=pending;
  if(draft?.kind==='vehiculo'){
    el('publish').disabled=true;
    try{
      const response=await fetch('/api/vehicles',{method:'POST',headers:{'X-Notebook':notebook,'Content-Type':'application/json'},body:JSON.stringify({id:draft.editId||draft.id,vehicle:draft.vehicle})});
      if(!response.ok)throw Error((await response.json()).error);
      savedFleet=(await response.json()).vehicles;
      if(pending!==draft)return;
      pending=null;savePreview();el('discard-preview').hidden=true;setNotice('summary','Vehículo guardado en tu perfil.','success');el('publish').hidden=true;
    }catch(e){if(pending===draft)setNotice('summary',e.message,'error');}
    finally{if(pending===draft)el('publish').disabled=false;}
    return;
  }
  if(!draft || !el('confirm-points').checked)return;
  const endpoints=['origin','destination'].map(key=>el('point-'+key).value.trim());
  if(endpoints.some(value=>!value)){setNotice('summary','Completá los dos lugares y confirmalos.','warning');return;}
  const alias=el('profile-name').value.trim();
  if(!alias){setNotice('location-status','Escribí el nombre o alias que querés usar.','warning');return;}
  const published={...draft,alias,endpoints,logisticsConfirmed:true};
  if(published.kind==='pedido' && published.coordinates.home){
    published.homeReference=el('point-home').value.trim();
  }
  if(published.kind==='pedido' && published.estimate)published.estimateConfirmed=true;
  if(published.kind==='oferta'){
    published.returnToStart=el('return-to-start').checked;
    published.returnStart=published.returnToStart?el('return-start').value:null;
  }
  el('publish').disabled=true;
  try{
    const board=await loadBoard(published,{id:published.id});
    try{localStorage.setItem('camino.alias',alias);}catch{/* La preferencia local es opcional después del alta. */}
    // Si la persona abrió otra vista previa durante el guardado, el resultado
    // pertenece a la ficha anterior y no debe borrar el borrador actual.
    if(pending!==draft)return;
    const withoutOrders=published.kind==='oferta'&&!board.matches.some(match=>match.mine===published.id&&match.kind==='pedido');
    const message=withoutOrders?'Viaje publicado. Por ahora no hay pedidos compatibles.':'Aviso publicado. Las coincidencias de este aviso aparecen en la conversación.';
    pending=null;savePreview();el('discard-preview').hidden=true;el('locations').hidden=true;el('publish').hidden=true;setNotice('summary',message,'success');
  }catch(e){if(pending===draft)setNotice('summary',e.message,'error');}
  finally{if(pending===draft)el('publish').disabled=!el('confirm-points').checked;}
};
el('refresh').onclick=()=>loadBoard().catch(e=>setNotice('chat-match-status',e.message,'error'));
void loadBoard(undefined,activeChatMatches,{resume:true}).catch(e=>setNotice('chat-match-status',e.message,'error'));
// La pestaña visible descubre cambios sin llamar al modelo. Las rutas y
// cotizaciones se comprueban sólo para las fichas que cambiaron.
setInterval(watchMatches,30000);
document.addEventListener('visibilitychange',watchMatches);
// También hay autores de avisos sin viajes o pedidos. Su bandeja tiene su
// propio ciclo y deja de consultar cuando la pestaña no está visible.
function watchRoadActivity(){
  if(!document.hidden&&!boardLoading)void refreshRoadActivity().catch(()=>{});
}
setInterval(watchRoadActivity,60000);
document.addEventListener('visibilitychange',watchRoadActivity);

// Only the preview owner sees precise meeting places. Towns still drive corridor matching.
let noticeMap;
const locationPins={};
const tripLocationHelp='Indicá desde dónde salís y cuál es tu destino personal.';
let basePreviewLine,basePreviewRequest;
let updateDraftOfferPoints=()=>{};

// El borrador envía los puntos del traslado y sus restricciones. Una búsqueda
// de un viaje publicado sólo envía su ID: el servidor vuelve a leer la ficha.
function offerSearchDraft(draft){
  const {origin,destination}=draft.coordinates;
  const {kind,start,end,kg}=draft;
  const input={kind,start,end,kg,origin:draft.origin,destination:draft.destination,coordinates:{origin,destination}};
  if(kind==='oferta'){
    const {vehicleId,vehicleType,availableVolumeM3,loads,minimumFee}=draft;
    return {...input,vehicleId,vehicleType,availableVolumeM3,loads,minimumFee,returnToStart:el('return-to-start').checked,returnStart:el('return-start').value};
  }
  const {quantity,lengthM,widthM,heightM,estimate,pickups,cargo,partiallyDeclared}=draft;
  return {...input,quantity,lengthM,widthM,heightM,estimate,pickups,cargo,partiallyDeclared};
}

function offerSearchControl(panel,notice,{published=false}={}){
  const section=document.createElement('div'),button=document.createElement('button');
  const results=document.createElement('ol'),status=document.createElement('output');
  const groups=document.createElement('div');
  if(published){
    section.className='published-order-search';
    const heading=document.createElement('h4');
    heading.textContent='Pedidos disponibles para este viaje';
    section.append(heading);
  }else section.id='draft-offers';
  button.type='button';
  status.className='notice';status.setAttribute('aria-live','polite');
  section.append(button,status,results,groups);panel.append(section);
  const trip=notice.kind==='oferta';
  const isCurrent=()=>published?section.isConnected:pending===notice;
  let revision=0,offset=0,unverified=0,points=null,combinationUnverified=false;
  let minimumFee=notice.minimumFee,agreedIncome=0,searchRevision;
  const orders=new Map();
  let bestGroups=[];
  const dateTime=new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Argentina/Buenos_Aires'});
  const money=new Intl.NumberFormat('es-AR',{style:'currency',currency:'ARS'});
  const distance=new Intl.NumberFormat('es-AR',{maximumFractionDigits:2});
  function clearResults(){
    offset=0;
    unverified=0;
    combinationUnverified=false;
    orders.clear();
    searchRevision=undefined;
    bestGroups=[];
    results.replaceChildren();
    groups.replaceChildren();
  }
  function compareGroups(verifiedGroups){
    const ranked=new Map(bestGroups.map(group=>[group.ids.join(','),group]));
    for(const group of verifiedGroups){
      const amounts=group.ids.map(id=>orders.get(id)?.amount);
      const income=amounts.every(Number.isFinite)?Math.round(amounts.reduce((sum,amount)=>sum+amount,agreedIncome)*100)/100:null;
      ranked.set(group.ids.join(','),{...group,income,reaches:income===null?null:income>=minimumFee});
    }
    // Mantener las mejores alternativas acota las consultas con los pedidos
    // de la página siguiente y da un orden único a todos los resultados.
    bestGroups=[...ranked.values()].sort((a,b)=>Number(b.reaches===true)-Number(a.reaches===true)||
      b.ids.length-a.ids.length||(b.income??-Infinity)-(a.income??-Infinity)||a.modifiedKm-b.modifiedKm||
      a.ids.join(',').localeCompare(b.ids.join(','))).slice(0,3);
    groups.replaceChildren();
    if(!bestGroups.length)return;
    const list=document.createElement('ul'),heading=document.createElement('h4');
    heading.textContent='Combinaciones verificadas';
    for(const group of bestGroups){
      const item=document.createElement('li');
      const indexes=group.ids.map(id=>orders.get(id).index).sort((a,b)=>a-b);
      item.textContent='Pedidos '+indexes.join(' + ')+
        ' · '+(group.income===null?'Tarifa pendiente':money.format(group.income)+' estimados')+
        (group.reaches===null?'':group.reaches?' · Alcanza tu mínimo':' · Por debajo de tu mínimo')+
        ' · '+distance.format(group.originalKm)+(published?' km del plan vigente, ':' km sin pedidos, ')+
        distance.format(group.modifiedKm)+(published?' km al sumar estos pedidos':' km con pedidos');
      list.append(item);
    }
    groups.append(heading,list);
  }
  button.onclick=async()=>{
    if(button.disabled||section.hidden||!isCurrent())return;
    const current=revision;
    // Si falló el proveedor en alguna página, un recorrido nuevo vuelve a
    // verificar todos los candidatos y evita duplicar las filas anteriores.
    if(offset===null)clearResults();
    button.disabled=true;
    button.hidden=true;
    status.dataset.state='loading';status.textContent=trip?'Verificando pedidos compatibles…':'Verificando viajes compatibles…';
    const input=published?{tripId:notice.id}:{draft:offerSearchDraft(notice)};
    let restarted=false;
    try{
      // La paginación limita el trabajo de cada petición vial. El chat
      // consume las páginas de a una para que el usuario no tenga que pedirlas.
      do{
        // Además de las mejores combinaciones, guardar dos pedidos livianos
        // permite empezar un grupo nuevo aunque los anteriores ya estén llenos.
        const singles=[...orders.values()].sort((a,b)=>a.kg-b.kg||a.extraKm-b.extraKm).slice(0,2);
        const frontier=[...bestGroups.map(group=>group.ids),...singles.map(order=>[order.id])];
        const response=await fetch('/api/notices/preview-offers',{method:'POST',headers:{'X-Notebook':notebook,'Content-Type':'application/json'},
          body:JSON.stringify({offset,...input,frontier})});
        const data=await response.json();
        if(current!==revision||!isCurrent())return;
        if(!response.ok)throw Error(data.error);
        if(searchRevision&&searchRevision!==data.searchRevision){
          clearResults();
          if(restarted)throw Error('El viaje cambió durante la búsqueda. Reintentá para actualizar las propuestas.');
          restarted=true;
          continue;
        }
        if(trip){({minimumFee,agreedIncome,searchRevision}=data);}
        for(const offer of data.offers){
          if(offer.id&&orders.has(offer.id))continue;
          const option=document.createElement('li');
          option.textContent=offer.origin+' → '+offer.destination+(trip?' · '+offer.kg+' kg · Disponible desde ':' · Salida ')+dateTime.format(offer.starts)+
            ' · '+(offer.amount===null?offer.condition:money.format(offer.amount)+' estimados')+
            (offer.deliveryAt!=null?' · Entrega estimada '+dateTime.format(offer.deliveryAt):'')+' · Desvío '+distance.format(offer.extraKm)+' km';
          results.append(option);
          if(offer.id)orders.set(offer.id,{...offer,index:results.children.length});
        }
        if(data.combinations?.length)compareGroups(data.combinations);
        offset=data.nextOffset;
        unverified+=data.unverified;
        combinationUnverified ||= data.combinationUnverified===true;
      }while(offset!==null);
      status.dataset.state=unverified||combinationUnverified?'warning':'info';
      const candidates=trip?'pedidos':'viajes';
      status.textContent=(results.children.length?(published?'Ingresos proyectados con los pedidos ya acordados y los nuevos compatibles.':trip?'Estimaciones. Publicá el viaje para quedar disponible para esos pedidos.':'Estimaciones. Publicá el pedido para elegir una oferta.'):
        'Sin '+candidates+' verificados por ahora.')+
        (unverified?' No se pudieron verificar '+unverified+' '+candidates+'.':'')+
        (combinationUnverified?' Algunas combinaciones quedaron sin verificar.':'');
      button.hidden=!unverified&&!combinationUnverified;
      button.textContent='Reintentar búsqueda';
    }catch(error){
      if(current===revision&&isCurrent()){
        status.dataset.state='error';status.textContent=error.message;
        button.hidden=false;button.textContent='Reintentar búsqueda';
      }
    }
    finally{if(current===revision&&isCurrent())button.disabled=false;}
  };
  if(published){
    void button.onclick();
    return;
  }
  return (confirmed=false)=>{
    const {origin,destination}=notice.coordinates;
    const returnTime=trip&&el('return-to-start').checked?el('return-start').value:null;
    const next=JSON.stringify([origin,destination,returnTime,...(notice.pickups??[]).slice(1).map(stop=>stop.point)]);
    if(next===points){
      if(confirmed&&offset===0)void button.onclick();
      return;
    }
    points=next;
    revision++;
    clearResults();
    status.textContent='';
    button.textContent=trip?'Consultar pedidos preliminares':'Consultar ofertas preliminares';
    section.hidden=!origin||!destination||returnTime===''||(notice.pickups??[]).slice(1).some(stop=>!stop.point);
    button.hidden=false;
    button.disabled=false;
    if(confirmed)void button.onclick();
  };
}

async function refreshBasePreview(){
  basePreviewRequest?.abort();
  basePreviewLine?.remove();
  basePreviewLine=null;
  const draft=pending;
  if(draft?.kind!=='oferta')return;
  const {origin,destination}=draft.coordinates;
  const status=el('locations-role');
  if(!origin||!destination){status.textContent=tripLocationHelp;return;}
  const roundTrip=el('return-to-start').checked;
  const points=roundTrip?[origin,destination,origin]:[origin,destination];
  const path=points.map(([lat,lon])=>lon+','+lat).join(';');
  const controller=new AbortController();
  basePreviewRequest=controller;
  const current=()=>pending===draft&&!controller.signal.aborted;
  status.textContent='Verificando el recorrido personal por caminos…';
  try{
    const response=await fetch('/api/route?points='+encodeURIComponent(path),{signal:controller.signal});
    const {route}=await response.json();
    if(!current())return;
    if(!response.ok||!route)throw Error('Ruta no disponible');
    if(noticeMap){
      basePreviewLine=L.geoJSON(route.geometry,{style:{color:'var(--chart-5)',weight:5}}).addTo(noticeMap);
      noticeMap.fitBounds(basePreviewLine.getBounds(),{padding:[24,24],maxZoom:16});
    }
    const km=(route.distance/1000).toLocaleString('es-AR',{maximumFractionDigits:1});
    status.textContent='Ruta base '+(roundTrip?'(ida y vuelta)':'(ida)')+' · '+km+' km · '+Math.round(route.duration/60)+' min de manejo estimados.';
  }catch{
    // Los puntos se pueden guardar durante una caída. El servidor comprueba
    // el recorrido por caminos antes de permitir una cotización.
    if(current())status.textContent='El proveedor vial no pudo verificar la ruta base.';
  }
}
function setNoticePoint(key,lat,lng){
  if(!pending?.coordinates)return;
  pending.coordinates[key]=[lat,lng];
  const extra=key.startsWith('pickup-')?pending.pickups?.[Number(key.slice(7))]:null;
  if(extra)extra.point=[lat,lng];
  const label=extra?extra.name:el(key+'-label').textContent;
  if(noticeMap){
    if(locationPins[key])locationPins[key].setLatLng([lat,lng]);
    else {
      const caption=document.createElement('span');
      caption.textContent=label;
      locationPins[key]=L.marker([lat,lng],{alt:label}).addTo(noticeMap).bindPopup(caption);
    }
  }
  const input=el('point-'+key);
  if(extra){
    input.textContent=lat.toFixed(6)+', '+lng.toFixed(6);el('confirm-points').checked=false;el('publish').disabled=true;savePreview();updateDraftOfferPoints();return;
  }
  if(!input.value.trim()||/^-?[\d.]+, -?[\d.]+$/.test(input.value))input.value=lat.toFixed(6)+', '+lng.toFixed(6);
  input.oninput();
  setNotice('location-status',label+' marcado.','success');
  if(pending.kind==='oferta')void refreshBasePreview();
  if(key==='origin'||key==='destination')updateDraftOfferPoints();
}
function prepareEndpoints(data){
  const panel=el('locations');
  panel.hidden=false;
  pending.coordinates={};
  const trip=data.kind==='oferta';
  const labels=trip?['Salida del viaje','Destino personal']:['Retiro del objeto','Entrega del objeto'];
  el('point-legend').textContent=trip?'Tu recorrido previsto':'Recorrido del objeto';
  el('return-leg').hidden=!trip;el('return-to-start').checked=trip&&data.returnToStart===true;
  el('return-start').value=data.returnStart||'';
  function updateReturnTime(){el('return-time').hidden=!trip||!el('return-to-start').checked;}
  function reviewChanges(){el('confirm-points').checked=false;el('publish').disabled=true;savePreview();}
  el('return-to-start').onchange=()=>{updateReturnTime();reviewChanges();updateDraftOfferPoints();void refreshBasePreview();};
  el('return-start').oninput=()=>{reviewChanges();updateDraftOfferPoints();};
  updateReturnTime();
  for(const [index,key] of ['origin','destination'].entries()){
    el(key+'-label').textContent=labels[index];
    el(key+'-option').textContent=labels[index];
    el('gps-'+key).textContent='Usar mi ubicación para '+labels[index].toLowerCase();
  }
  const extras=el('additional-pickups');extras.textContent='';
  const selector=el('pin-target');
  // Las opciones adicionales pertenecen a esta vista previa; no reutilizar
  // marcadores ni respuestas GPS de un pedido anterior.
  while(selector.options?.length>2)selector.remove(2);
  el('neighbor-location').hidden=trip;
  if(!trip){
    const option=document.createElement('option');option.value='home';option.textContent='Ubicación del vecino';selector.append(option);
  }
  if(!trip)for(const [index,pickup] of (data.pickups||[]).entries()){
    const line=document.createElement('p');
    line.textContent='Retiro '+(index+1)+' · '+pickup.name+' · '+pickup.serviceMinutes+' min'+(pickup.merchant&&!pickup.hoursConfirmed?' · Horario del comercio sin confirmar':'');
    extras.append(line);
    if(!index)continue;
    const key='pickup-'+index,option=document.createElement('option'),point=document.createElement('output'),gps=document.createElement('button');
    option.value=key;option.textContent='Retiro · '+pickup.name;selector.append(option);
    point.id='point-'+key;gps.textContent='Usar mi ubicación para '+pickup.name;
    const draft=pending;
    gps.onclick=()=>{
      if(!navigator.geolocation){setNotice('location-status','Marcá el retiro en el mapa.','info');return;}
      const before=pending.coordinates[key];
      navigator.geolocation.getCurrentPosition(pos=>{if(pending===draft&&before===pending.coordinates[key])setNoticePoint(key,pos.coords.latitude,pos.coords.longitude);},
        ()=>{setNotice('location-status','No se pudo leer el GPS. Marcá el retiro en el mapa.','error');});
    };
    line.append(gps,point);
    // El texto generado puede mencionar coordenadas, pero solo aceptamos las
    // fijadas por la persona en esta vista previa.
    delete pickup.point;
  }
  el('pin-target').value='origin';
  el('address-query').value='';
  const choices=el('address-options'),draft=pending;
  choices.replaceChildren();
  let search=0;
  function clearSearch(){search++;choices.replaceChildren();}
  selector.onchange=clearSearch;el('address-query').oninput=clearSearch;
  el('find-address').onclick=async()=>{
    clearSearch();
    const query=el('address-query').value.trim(),key=selector.value,token=search;
    if(!query)return;
    const current=()=>draft===pending&&token===search&&selector.value===key;
    try{
      const response=await fetch('/api/address?q='+encodeURIComponent(query));
      if(!response.ok)throw Error('El buscador no está disponible. Podés marcar el acceso en el mapa.');
      const rows=await response.json();
      if(!current())return;
      choices.textContent=rows.length?'Elegí el punto y revisá el marcador.':'Sin coincidencias. Podés marcar la tranquera en el mapa.';
      for(const row of rows){
        const button=document.createElement('button');button.textContent=row.label;
        button.onclick=()=>{if(current()){setNoticePoint(key,...row.point);noticeMap?.setView(row.point,16);clearSearch();}};
        choices.append(button);
      }
    }catch(e){if(current())choices.textContent=e.message;}
  };
  if(window.L){
    if(!noticeMap){
      // Mapa privado de publicación. Editar aquí jamás mueve los puntos
      // del recorrido educativo de Armstrong que aparece más abajo.
      noticeMap=L.map('notice-map').setView(town,12);
      globalThis.roadTileLayer(L).addTo(noticeMap);
      noticeMap.on('click',({latlng})=>{
        if(!pending?.coordinates)return;
        const key=el('pin-target').value;
        setNoticePoint(key,latlng.lat,latlng.lng);
        if(key==='origin'&&!pending.coordinates.destination)el('pin-target').value='destination';
      });
    }
    for(const key of Object.keys(locationPins)){locationPins[key].remove();delete locationPins[key];}
    noticeMap.invalidateSize();
  }
  el('profile-name').value=localStorage.getItem('camino.alias')||'';
  el('profile-name').oninput=savePreview;
  el('confirmation-label').textContent=data.kind==='pedido'
    ?'Confirmo los lugares, que ya pedí el producto y que la carga es legal y segura para este vehículo. El viajante solo la transporta.'+(data.estimate?' También confirmo los máximos con margen de la vista previa.':'')
    :'Confirmo los lugares y que ya tenía previsto este viaje por un motivo propio.';
  el('locations-role').textContent=data.kind==='pedido'?'Indicá dónde retirar el pedido y dónde entregarlo.':tripLocationHelp;
  // Reemplazar la ficha retira el trazado previo. Cambiar los puntos o el
  // regreso cancela la consulta anterior para que sólo aparezca el tramo actual.
  void refreshBasePreview();
  el('confirm-points').checked=false;
  el('publish').disabled=true;
  for(const key of (trip?['origin','destination']:['origin','destination','home'])){
    const input=el('point-'+key), gps=el('gps-'+key);
    input.value='';
    input.placeholder=key==='home'?'Dirección o referencia rural':key==='origin'?data.origin:data.destination;
    // Ignore late fixes after a new preview or manual correction.
    const preview=pending;
    input.oninput=reviewChanges;
    gps.onclick=()=>{
      if(!navigator.geolocation){setNotice('location-status','Escribí el lugar. Este navegador no ofrece ubicación.','warning');return;}
      const previous=input.value;
      setNotice('location-status','Buscando ubicación…','loading');
      navigator.geolocation.getCurrentPosition(position=>{
        if(preview!==pending || previous!==input.value)return;
        setNoticePoint(key,position.coords.latitude,position.coords.longitude);
        noticeMap?.setView(pending.coordinates[key],15);
        setNotice('location-status','Precisión aproximada: '+Math.round(position.coords.accuracy)+' m. Revisá si estás en el lugar correcto.','info');
      },()=>{if(preview===pending)setNotice('location-status','No se obtuvo ubicación. Escribí el comercio, dirección o acceso rural.','error');},{enableHighAccuracy:true,timeout:12000});
    };
  }
  setNotice('location-status','');
  el('draft-offers')?.remove();
  updateDraftOfferPoints=offerSearchControl(panel,pending);
  updateDraftOfferPoints();
  el('confirm-points').onchange=()=>{
    const ready=['origin','destination'].every(key=>el('point-'+key).value.trim()&&pending?.coordinates[key])&&(pending.pickups||[]).slice(1).every(p=>Array.isArray(p.point));
    if(data.kind==='pedido'&&el('point-home').value.trim()&&!pending.coordinates.home){
      el('confirm-points').checked=false;el('publish').disabled=true;setNotice('location-status','Marcá la ubicación del vecino o dejá la referencia vacía.','warning');return;
    }
    if(!ready){el('confirm-points').checked=false;setNotice('location-status','Primero completá origen y destino.','warning');}
    el('publish').disabled=!el('confirm-points').checked;
    // La confirmación dispara la consulta sin un paso adicional en el chat.
    if(el('confirm-points').checked)updateDraftOfferPoints(true);
  };
}

restorePreview();
