const byId=id=>document.getElementById(id);
const normal=value=>value.normalize('NFD').replace(/\p{M}/gu,'').trim().toLowerCase();
const date=value=>new Intl.DateTimeFormat('es-AR',{timeZone:'America/Argentina/Buenos_Aires',dateStyle:'short',timeStyle:'short'}).format(value);
const now=()=>Date.now();
const embedded=new URL(location.href).searchParams.get('in')==='chat'&&window.parent!==window;
if(embedded)document.body.classList.add('embedded-chat');
const localKey='camino.notebook';
const notebook=localStorage.getItem(localKey)||crypto.randomUUID();
localStorage.setItem(localKey,notebook);
// Las identidades de la simulación se regeneran con la sesión del documento.
const simulatedActors=Array.from({length:3},()=>crypto.randomUUID());
const initialScope=new URL(location.href).searchParams.get('scope');
byId('scope').value=initialScope==='armstrong'?'armstrong':'real';
let scope=byId('scope').value, policy, alerts=[],nextOffset, draft=null, intention='auto', map, layers, drawing, editField, generation=0;
const heading={camino:'Estado del camino',infraestructura:'Infraestructura',circulacion:'Circulación',clima:'Clima',otros:'Otros'};
const severity=['Informativo','Precaución','Camino cortado'];
const actions=['Sigue ocurriendo','Empeoró','Mejoró','Ya está transitable','Está solucionado','No encontré el problema','Información incorrecta'];
const colors={'Informativo':'#286766','Precaución':'#92661d','Camino cortado':'#ac303e'};

function node(tag,value){
  const element=document.createElement(tag);
  if(value!=null)element.textContent=value;
  return element;
}
function button(label,action){
  const element=node('button',label);
  element.type='button';
  element.addEventListener('click',()=>run(action));
  return element;
}
function link(label,url){
  const element=node('a',label);
  element.href=url;
  return element;
}
function run(action){
  Promise.resolve().then(action).catch(error=>{byId('status').textContent=error.message;});
}
async function api(params={},input,actor=scope==='armstrong'?simulatedActors[0]:notebook){
  const query=new URLSearchParams({scope,...params});
  const response=await fetch('/api/community?'+query,{headers:{'X-Notebook':actor,...(input?{'Content-Type':'application/json'}:{})},
    method:input?'POST':'GET',body:input?JSON.stringify(input):undefined});
  const result=await response.json();
  if(!response.ok)throw Object.assign(Error(result.error),result);
  return result;
}
function message(value,speaker='assistant'){
  const line=node('p',value);
  line.dataset.speaker=speaker;
  byId('messages').append(line);
  byId('messages').scrollTop=byId('messages').scrollHeight;
}
function choose(values,action){
  byId('choices').replaceChildren(...Object.entries(values).map(([value,label])=>button(label,()=>action(value))));
}
function options(values){
  return Object.fromEntries(values.map(value=>[value,value]));
}
function oneLine(a){
  return a.subtype+' · '+a.severity+' · '+a.reference+' · '+a.status;
}
function showStatus(value){
  byId('status').textContent=value;
}
function active(alert){return !['Solucionado','Vencido'].includes(alert.status);}
function inLayer(alert){
  switch(byId('layer').value){
    case 'closed':return active(alert)&&alert.severity==='Camino cortado';
    case 'caution':return active(alert)&&alert.severity==='Precaución';
    case 'recent':return active(alert)&&now()-alert.at<24*3600000;
    case 'confirmed':return active(alert)&&alert.status==='Corroborado por la comunidad';
    case 'history':return !active(alert);
    case 'all':return true;
    default:return alert.category===byId('layer').value&&active(alert);
  }
}
function renderMap(){
  byId('alerts').replaceChildren();
  layers?.clearLayers();
  const visible=alerts.filter(inLayer);
  for(const alert of visible){
    const item=node('li');
    item.append(button(oneLine(alert),()=>showDetail(alert.id)));
    byId('alerts').append(item);
    if(!layers)continue;
    const color=active(alert)?colors[alert.severity]:'#6c736d';
    const style={color,weight:5,dashArray:alert.status==='Reportado'||!active(alert)?'6 5':null};
    L.geoJSON(alert.geometry,{style,pointToLayer:(_,point)=>L.circleMarker(point,{...style,radius:8,fillOpacity:alert.status==='Reportado'?.35:.85})})
      .on('click',()=>run(()=>showDetail(alert.id))).addTo(layers);
  }
  if(!visible.length)byId('alerts').append(node('li','No hay avisos en esta selección.'));
}
async function refresh(append=false){
  const version=generation;
  const data=await api({...((embedded&&!byId('province').value&&!byId('locality').value)?{mode:'context'}:{}),province:byId('province').value,locality:byId('locality').value,...(append?{offset:nextOffset}:{})});
  if(version!==generation)return;
  policy=data.policy;
  nextOffset=data.nextOffset;
  alerts=append?[...alerts,...data.alerts]:data.alerts;
  byId('more').hidden=nextOffset==null;
  renderMap();
  if(!append&&layers?.getBounds().isValid())map.fitBounds(layers.getBounds().pad(.15),{maxZoom:14});
}
async function inbox(){
  const version=generation;
  const [{notifications},{follows}]=await Promise.all([api({mode:'notifications'}),api({mode:'follows'})]);
  if(version!==generation)return;
  byId('inbox').replaceChildren(...notifications.map(item=>{
    const li=node('li');
    li.append(button(oneLine(item.alert),()=>showDetail(item.alert.id)),node('p',item.reasons.join(' ')));
    if(item.confirmedTrip)li.append(node('p','No se verificó un camino alternativo seguro.'),link('Ver mis operaciones',embedded?'#':'/#chat'));
    return li;
  }));
  if(!notifications.length)byId('inbox').append(node('li','No hay alertas vigentes para tus zonas y operaciones.'));
  // La capa usa únicamente las zonas del perfil actual y se mantiene aparte
  // del filtro de incidentes. Leaflet recibe el radio en metros.
  followedZones?.clearLayers();
  byId('follows').replaceChildren(...follows.map(zone=>{
    const li=node('li',zone.label+' · '+zone.radius+' km ');
    if(followedZones){
      const [lon,lat]=zone.geometry.coordinates;
      const circle=L.circle([lat,lon],{radius:zone.radius*1000,color:'#314b86',fillOpacity:.08,dashArray:'6 4'})
        .bindTooltip(node('span',zone.label)).addTo(followedZones);
      li.append(button('Ver zona en el mapa',()=>{
        followedZones.addTo(map);
        map.fitBounds(circle.getBounds(),{padding:[20,20],maxZoom:14});
        byId('map').scrollIntoView({block:'center'});
      }));
    }
    li.append(button('Dejar de seguir',async()=>{await api({mode:'follows'},{key:zone.key,remove:true});await inbox();}));
    return li;
  }));
}
function image(data){
  const photo=node('img');
  photo.className='community-preview';
  photo.src=data;
  photo.alt='Fotografía del aviso';
  return photo;
}
async function showDetail(id){
  const version=generation, alert=await api({id});
  if(version!==generation)return;
  const detail=byId('detail');
  detail.replaceChildren(node('h3',alert.subtype),node('p',alert.description),
    node('p',alert.severity+' · '+alert.status+' · '+alert.confidence),
    node('p',[alert.reference,alert.locality,alert.province,alert.jurisdiction,alert.region].filter(Boolean).join(' · ')),
    node('p','Observado '+date(alert.observed)+' · Publicado '+date(alert.at)+' · Última actualización '+date(alert.updated)+' · Vigencia hasta '+date(alert.expires)));
  if(alert.verified)detail.append(node('p','Fuente externa declarada por administración — '+alert.verified));
  if(map){
    const frame=L.geoJSON(alert.geometry).getBounds();
    if(frame.isValid())map.fitBounds(frame.pad(.2),{maxZoom:15});
  }
  if(alert.photo)detail.append(image(alert.photo));
  const counts=Object.entries(alert.counts).filter(([,count])=>count).map(([type,count])=>type+' ('+count+')');
  detail.append(node('p',counts.join(' · ')||'Sin actualizaciones comunitarias.'));
  const history=node('ul');
  history.append(node('li','Reporte inicial · '+date(alert.at)+(alert.reporter?' · participante '+alert.reporter:'')));
  for(const entry of alert.history){
    const item=node('li',entry.kind+' · '+date(entry.at)+(entry.actor?' · participante '+entry.actor:'')+(entry.note?' · '+entry.note:''));
    if(entry.photo)item.append(image(entry.photo));
    history.append(item);
  }
  const disclosure=node('details');
  disclosure.append(node('summary','Historial'),history);
  detail.append(disclosure);
  const form=node('form'), kind=node('select'), note=node('input'), photo=node('input');
  kind.setAttribute('aria-label','Tipo de actualización');
  for(const action of actions)kind.add(new Option(action,action));
  note.placeholder='Comentario opcional';note.setAttribute('aria-label','Comentario opcional');note.maxLength=1000;
  photo.type='file';photo.accept='image/*';photo.setAttribute('aria-label','Foto de la actualización');
  const send=node('button','Guardar actualización');send.type='submit';
  form.className='community-row';form.append(kind,note,photo,send);
  let pending=null;
  form.addEventListener('submit',event=>{
    event.preventDefault();
    run(async()=>{
      send.disabled=true;
      try{
        pending??=await updatePayload(kind.value,note.value,photo.files[0]);
        const saved=await api({id,mode:'update'},pending);
        pending=null;
        showStatus('Actualización guardada.');
        await Promise.all([showDetail(saved.id),refresh(),inbox()]);
      }finally{send.disabled=false;}
    });
  });
  detail.append(form);
  if(scope==='armstrong'){
    detail.append(button('Simular confirmación de una vecina',()=>simulateUpdate(id,actions[0],1)),
      button('Simular que el camino volvió a abrir',async()=>{
        // Los participantes ficticios tienen credenciales distintas. La
        // resolución recorre las mismas validaciones del ámbito comunitario.
        const body=await updatePayload(actions[4],'Actualización ficticia');
        await api({id,mode:'update'},body,simulatedActors[1]);
        await simulateUpdate(id,actions[4],2);
      }));
  }
}
async function updatePayload(kind,note,file){
  return {event:crypto.randomUUID(),kind,note,photo:file?await encodePhoto(file):null};
}
async function simulateUpdate(id,kind,index){
  const body=await updatePayload(kind,'Actualización ficticia de Armstrong');
  await api({id,mode:'update'},body,simulatedActors[index]);
  await Promise.all([showDetail(id),refresh(),inbox()]);
}
async function encodePhoto(file){
  if(!file.type.startsWith('image/')||file.size>15000000)throw Error('Elegí una imagen de hasta 15 MB.');
  const bitmap=await createImageBitmap(file);
  try{
    // Reencodificar descarta EXIF, incluido el GPS original de la cámara.
    const ratio=Math.min(1,720/Math.max(bitmap.width,bitmap.height));
    const canvas=node('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
    canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    for(const quality of [.78,.6,.42]){
      const result=canvas.toDataURL('image/jpeg',quality);
      if(result.length<=230000)return result;
    }
    throw Error('La imagen es demasiado grande. Elegí otra foto.');
  }finally{bitmap.close();}
}

// Primero van las expresiones específicas, como «los camiones no pasan
// pero los autos sí». Una clasificación genérica por «barro» perdería ese dato.
const intakeRules=[
  [/\b(?:camiones|pesados)\b/,/\bno pasan\b|\bdificultad\b/, 'camino','Dificultad para vehículos pesados'],
  [/\bembarrad[oa]s?\b/,/./, 'camino','Barro'],
  [/\bderrumbe|\bse vino abajo la barranca/,/./, 'camino','Desmoronamiento'],
  [/\b(?:cortaron el camino|camino cortado)\b/,/./, 'camino','Camino cortado'],
  [/\bpuente\b/,/\b(?:rompio|danad[oa]|rot[oa]|destruid[oa])\b/, 'infraestructura','Puente dañado'],
  [/\bpuente\b/,/\b(?:inundad[oa]|agua tapo|cubierto de agua)\b/, 'infraestructura','Puente inundado'],
  [/\btranqueras?\b/,/\bcerr(?:aron|ad[oa]s?)\b/, 'infraestructura','Acceso cerrado'],
  [/\bchoc(?:aron|o|que)\b/,/./, 'circulacion','Accidente'],
  [/\bencaj(?:o|ad[oa]|aron)\b/,/./, 'circulacion','Vehículo encajado'],
  [/\b(?:motoniveladora|tractor|maquinaria)\b/,/\btrabaj(?:a|an|ando)\b/, 'circulacion','Maquinaria trabajando'],
  [/\b(?:camion|vehiculo|auto)\b/,/\b(?:parad[oa]|detenid[oa])\b/, 'circulacion','Vehículo detenido'],
  [/\b(?:cae|cayendo|cayo) piedra\b/,/./, 'clima','Granizo'],
  [/\bneblina\b/,/./, 'clima','Niebla'],
  [/\b(?:otro tipo de aviso|situacion distinta)\b/,/./, 'otros','Otro'],
  [/lluvias?/,/inund/, 'clima','Inundación por lluvias'],
  [/puente/,/danad|rot|destruid/, 'infraestructura','Puente dañado'],
  [/puente/,/inund/, 'infraestructura','Puente inundado'],
  [/alcantarilla/,/tapad|obstru/, 'infraestructura','Alcantarilla tapada'],
  [/maquinaria/,/trabaj/, 'circulacion','Maquinaria trabajando'],
  [/vehiculo|camion|auto/,/detenid/, 'circulacion','Vehículo detenido'],
  [/inund|aneg/,/./, 'camino','Inundación']
];
function classify(value){
  const text=normal(value);
  const rule=intakeRules.find(([first,second,group,subtype])=>first.test(text)&&second.test(text)&&policy.categories[group]?.includes(subtype));
  if(rule)return rule.slice(2);
  const words=' '+text.replace(/[^a-z0-9 ]+/g,' ')+' ';
  for(const [group,subtypes] of Object.entries(policy.categories)){
    const match=subtypes.find(kind=>words.includes(' '+normal(kind)+' ')||kind==='Obra'&&/\bobras\b/.test(text));
    if(match)return [group,match];
  }
  const stems=[[/pozo/,'camino','Pozos'],[/huellon/,'camino','Huellones'],[/encajad/,'circulacion','Vehículo encajado'],[/tranquer.*cerrad/,'infraestructura','Acceso cerrado'],[/cortad|no (?:se )?puede pasar/,'camino','Camino cortado']];
  return stems.find(([re,group,subtype])=>re.test(text)&&policy.categories[group]?.includes(subtype))?.slice(1)??[];
}
function parsePoint(value){
  const match=value.match(/(-?\d{1,2}\.\d+)\s*[,; ]\s*(-?\d{1,3}\.\d+)/);
  if(!match)return null;
  const [,lat,lon]=match.map(Number);
  return Math.abs(lat)<=90&&Math.abs(lon)<=180?[lon,lat]:null;
}
function observation(value){
  const clean=normal(value);
  const minutesAgo=clean.match(/\bhace\s+(\d{1,4})\s+minutos?\b/);
  if(minutesAgo)return now()-Number(minutesAgo[1])*60000;
  if(/\b(?:ahora|recien|hace un rato)\b/.test(clean))return now();
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format();
  const relative=clean.match(/\b(hoy|ayer)(?:\s+(?:a las )?(\d{1,2})(?::(\d{2}))?\s*(?:hs|h)?\b)?/);
  if(relative){
    if(relative[1]==='hoy'&&!relative[2])return now();
    const midnight=Date.parse(today+'T00:00:00-03:00')-(relative[1]==='ayer'?86400000:0);
    const hour=Number(relative[2]??12),minutes=Number(relative[3]??0);
    return hour<24&&minutes<60?midnight+(hour*60+minutes)*60000:null;
  }
  const iso=value.match(/\b(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})\b/);
  return iso?Date.parse(iso[1]+'T'+iso[2]+':00-03:00'):null;
}
function reportGeometry(value){
  const point=parsePoint(value);
  const span=value.match(/\bdesde\s+(.+?)\s+hasta\s+(.+)/i);
  if(span){
    const start=parsePoint(span[1]),end=parsePoint(span[2]);
    if(start&&end&&start.some((coordinate,i)=>coordinate!==end[i]))return {type:'LineString',coordinates:[start,end]};
  }
  return point?{type:'Point',coordinates:point}:null;
}
function impact(value){
  const text=normal(value);
  // Sólo se publica un corte si el usuario describe un bloqueo explícito.
  // La restricción de un tipo de vehículo o un carril libre indican precaución.
  if(/\b(?:los autos si|un carril libre|paso alternado|paso parcial)\b/.test(text))return 'Precaución';
  if(/\b(?:esta cortad[oa]|no se puede (?:pasar|circular|cruzar|entrar)|no hay paso|no dejan pasar a nadie|totalmente intransitable)\b/.test(text))return 'Camino cortado';
  if(/\b(?:precaucion|cuidado|despacio|cuesta circular|dificil circular|apenas se ve)\b/.test(text))return 'Precaución';
  if(/\b(?:informativo|se circula normalmente|el camino esta libre|se pasa normalmente)\b/.test(text))return 'Informativo';
  return undefined;
}
function extractReportFields(value){
  const clean=normal(value);
  const [category,subtype]=classify(value);
  const place=value.match(/\b(?:localidad(?: de)?|(?:es|queda|ocurre) en|cerca de)\s+([^,.;]+),\s*([^,.;]+)/i);
  const reference=value.match(/\b((?:el )?(?:camino (?:hacia|a|entre|al|desde|del)|acceso (?:al|a|hacia|del)) [^,.;]+|(?:km|kilómetro)\s+\d+[^,.;]*)/i);
  const observed=observation(value);
  const ongoing=/\b(?:ya (?:esta transitable|se soluciono)|ya no (?:ocurre|sigue))\b/.test(clean)?false:
    /\b(?:sigue (?:ocurriendo|inundad[oa]|cortad[oa]|igual)|en este momento|todavia pasa)\b/.test(clean)?true:undefined;
  return {category,subtype,severity:impact(value),observed:Number.isFinite(observed)&&observed<=now()+300000?observed:null,
    ongoing,locality:place?.[1]?.trim(),province:place?.[2]?.trim(),reference:reference?.[1],geometry:reportGeometry(value)};
}
function seed(value){
  const fields=extractReportFields(value);
  return {id:crypto.randomUUID(),description:value,...fields,
    locality:fields.locality||(scope==='armstrong'?'Armstrong':byId('locality').value.trim()),
    province:fields.province||(scope==='armstrong'?'Santa Fe':byId('province').value.trim())};
}
const questions={
  description:'¿Qué observaste?',
  category:'¿En qué categoría entra lo que informaste?',
  subtype:'¿Qué tipo de problema es?',
  severity:'¿Se puede circular? Elegí la gravedad según lo que observaste.',
  reference:'¿En qué camino o tramo ocurrió? Podés usar un acceso, dirección o referencia rural.',
  locality:'¿En qué localidad ocurrió?',
  province:'¿En qué provincia?',
  geometry:'Marcá un punto, tramo o área en el mapa. También podés compartir GPS o escribir latitud, longitud.',
  observed:'¿Cuándo lo observaste? Por ejemplo, hoy a las 14:30 o 2026-11-28 14:30.',
  ongoing:'¿Sigue ocurriendo?',
  attachment:'¿Querés adjuntar una foto? También podés revisar sin foto.'
};
const requiredFields=['description','category','subtype','severity','reference','locality','province','geometry','observed','ongoing'];
let currentField, reviewRevision=0;
function validDraftField(key){return key==='ongoing'?typeof draft[key]==='boolean':!!draft[key];}
async function advance(){
  const revision=++reviewRevision;
  const field=editField??requiredFields.find(key=>!validDraftField(key))??(!draft.attachment?'attachment':null);
  currentField=field;
  choose({},()=>{});
  byId('review').hidden=true;
  if(!field){await review(revision);return;}
  message(questions[field]);
  if(field==='category')choose(heading,value=>answer(value));
  if(field==='subtype')choose(options(policy.categories[draft.category]),value=>answer(value));
  if(field==='severity')choose(options(severity),value=>answer(value));
  if(field==='ongoing')choose({yes:'Sí, sigue ocurriendo',no:'Ya no ocurre'},value=>answer(value));
  if(field==='observed')choose({ahora:'Lo vi ahora'},value=>answer(value));
  if(field==='attachment')choose({skip:'Revisar sin foto'},value=>answer(value));
}
async function answer(value){
  const field=currentField, clean=normal(value);
  if(field===null){
    if(!byId('review').hidden&&/^(?:confirmo la publicacion|confirmo y publica|publica el aviso)[.!]?$/.test(clean))return publish({});
    message('Para publicar, escribí «Confirmo la publicación» o usá el botón de la ficha.');
    return;
  }
  if(!editField&&field!=='attachment'){
    // Una respuesta puede aportar varios datos. Completar sólo los huecos
    // detectados conserva lo anterior y evita repetir preguntas.
    for(const [key,extracted] of Object.entries(extractReportFields(value))){
      if(extracted!=null&&!validDraftField(key))draft[key]=extracted;
    }
    if(validDraftField(field))return advance();
  }
  switch(field){
    case 'category':{
      const key=Object.keys(heading).find(k=>k===clean||normal(heading[k])===clean);
      if(!key)throw Error('Elegí una de las categorías.');
      if(draft.category!==key)draft.subtype=null;
      draft.category=key;
      break;
    }
    case 'subtype':
    case 'severity':{
      const matches=field==='subtype'?policy.categories[draft.category]:severity;
      const option=matches.find(item=>normal(item)===clean);
      if(!option)throw Error('Elegí una de las opciones.');
      draft[field]=option;
      break;
    }
    case 'observed':{
      const time=observation(value);
      if(!time||time>now()+300000)throw Error('Indicá una fecha y hora ya observadas.');
      draft.observed=time;
      break;
    }
    case 'ongoing':
      if(/^(?:no\b|ya no\b|ya esta transitable)/.test(clean))draft.ongoing=false;
      else if(/^(?:yes|si\b|sigue\b)/.test(clean))draft.ongoing=true;
      else throw Error('Indicá si sigue ocurriendo.');
      break;
    case 'geometry':{
      const point=parsePoint(value);
      if(!point)throw Error('Marcá en el mapa o escribí coordenadas decimales, por ejemplo -32.78, -61.83.');
      draft.geometry={type:'Point',coordinates:point};
      break;
    }
    case 'attachment':
      if(!/^(?:skip|no(?:,? gracias)?|sin foto(?:,? gracias)?)[.!]?$/.test(clean))throw Error('Adjuntá una foto o elegí revisar sin foto.');
      draft.attachment=true;
      if(editField==='attachment')draft.photo=null;
      break;
    default:{
      const limits={description:1000,reference:300,locality:100,province:100};
      if(value.length>limits[field])throw Error('Acortá esa respuesta.');
      draft[field]=value;
    }
  }
  editField=null;
  await advance();
}
async function review(revision=++reviewRevision){
  const prepared=draft, version=generation;
  const {duplicates}=await api({mode:'check'},prepared);
  if(version!==generation||prepared!==draft||revision!==reviewRevision)return;
  const box=byId('review');
  box.hidden=false;
  const state=prepared.ongoing?'Sigue ocurriendo':'Ya no ocurre';
  const [south,west,north,east]=bounds(prepared.geometry);
  box.replaceChildren(node('h3','Revisar antes de publicar'),node('p',prepared.description),
    node('p',[heading[prepared.category],prepared.subtype,prepared.severity].join(' · ')),
    node('p',[prepared.reference,prepared.locality,prepared.province].join(' · ')),
    node('p',byId('shape').querySelector('[value="'+prepared.geometry.type+'"]').textContent+' · '+[south,west,north,east].map(v=>v.toFixed(5)).join(', ')),
    node('p','Observado '+date(prepared.observed)+' · '+state),
    node('p','El mapa compartirá la ubicación indicada del inconveniente. Revisá que la ficha no incluya domicilios privados.'));
  if(prepared.photo)box.append(image(prepared.photo));
  const fields=node('div');fields.className='community-row';
  for(const [field,label] of Object.entries({description:'Descripción',category:'Categoría',subtype:'Tipo',severity:'Gravedad',reference:'Referencia',locality:'Localidad',province:'Provincia',geometry:'Geometría',observed:'Fecha',ongoing:'Vigencia',attachment:'Foto'})){
    fields.append(button('Corregir '+label,()=>{editField=field;return advance();}));
  }
  box.append(fields);
  if(!duplicates.length)box.append(node('p','También podés escribir «Confirmo la publicación» en el chat.'));
  if(duplicates.length)box.append(node('h4','Posibles duplicados'));
  for(const item of duplicates)box.append(button('Confirmar y asociar con '+(item.reference??item.subtype),()=>publish({associate:item.id})));
  box.append(button(duplicates.length?'Confirmar y publicar por separado':'Confirmar y publicar',()=>publish({separate:duplicates.length>0})));
}
function bounds(geometry){
  const points=geometry.type==='Point'?[geometry.coordinates]:geometry.type==='Polygon'?geometry.coordinates[0]:geometry.coordinates;
  return [Math.min(...points.map(p=>p[1])),Math.min(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0]))];
}
let publishing=false;
async function publish(extra){
  if(publishing)return;
  const version=generation;
  publishing=true;
  try{
    const saved=await api({}, {...draft,...extra,confirmed:true});
    if(version!==generation)return;
    draft=null;
    currentField=null;
    intention='auto';
    byId('review').hidden=true;
    message('Aviso guardado · '+oneLine(saved));
    await Promise.all([refresh(),inbox(),showDetail(saved.id)]);
  }catch(error){
    if(version===generation&&error.duplicates)await review();
    throw error;
  }finally{publishing=false;}
}
async function consult(value){
  const version=generation;
  const clean=normal(value);
  const closed=/cortad|interrumpid/.test(clean);
  const [category,subtype]=classify(value);
  const place=clean.match(/(?:hacia|cerca de|en la zona de|en) (.+?)[?.!]*$/)?.[1];
  const generic=/^(?:mi campo|la zona|el camino|el campo)$/.test(place??'');
  let matches=[],offset=0;
  // Paginar antes de concluir que no hay coincidencias. La consulta local
  // devuelve hechos fechados y la confianza derivada del historial.
  do{
    const data=await api({offset,province:byId('province').value,locality:byId('locality').value});
    if(version!==generation)return;
    matches.push(...data.alerts.filter(a=>active(a)&&(!closed||a.severity==='Camino cortado')&&
      (!subtype||closed||a.subtype===subtype||(category==='camino'&&subtype==='Inundación'&&normal(a.subtype).includes('inund'))) &&
      (!place||generic||normal([a.locality,a.province,a.reference,a.description].join(' ')).includes(place))));
    offset=data.nextOffset;
  }while(offset!=null&&matches.length<6);
  if(!matches.length)message('No encontré reportes vigentes para esa consulta. La ausencia de avisos no garantiza que se pueda circular.');
  else{
    message(matches.slice(0,6).map(a=>oneLine(a)+' · Observado '+date(a.observed)+' · Actualizado '+date(a.updated)+' · '+a.confidence).join('\n'));
    choose(Object.fromEntries(matches.slice(0,6).map(a=>[a.id,'Ver '+a.reference])),showDetail);
  }
}
function draw(kind){
  if(!map)throw Error('No se pudo cargar el mapa. Podés ingresar coordenadas en el chat.');
  drawing={kind,points:[]};
  byId('finish').hidden=kind==='follow'||byId('shape').value==='Point';
  byId('map-help').textContent=kind==='follow'?'Marcá el centro de la zona que querés seguir.':'Marcá los puntos de la geometría. Para un tramo, incluí principio y fin.';
}
async function finishGeometry(){
  const {points}=drawing;
  const type=byId('shape').value;
  if(points.length<(type==='Polygon'?3:type==='LineString'?2:1))throw Error('Marcá los puntos que faltan.');
  if(!draft)throw Error('Iniciá el reporte en el chat antes de marcar.');
  draft.geometry={type,coordinates:type==='Point'?points[0]:type==='Polygon'?[[...points,points[0]]]:points};
  drawing=null;
  byId('finish').hidden=true;
  byId('map-help').textContent='Geometría agregada al reporte.';
  if(editField==='geometry')editField=null;
  await advance();
}
function chooseFollow(gps){
  const version=generation;
  const form=node('form'), label=node('input'), radius=node('input'), save=node('button','Seguir zona');
  form.className='community-row';
  label.placeholder='Nombre de la zona';label.setAttribute('aria-label','Nombre de la zona');
  radius.type='number';radius.min=.1;radius.max=50;radius.step=.1;radius.value=5;radius.setAttribute('aria-label','Radio en kilómetros');
  form.append(label,radius,save);
  byId('map-help').replaceChildren(form);
  form.onsubmit=event=>{
    event.preventDefault();
    run(async()=>{
      if(version!==generation)return;
      await api({mode:'follows'},{key:crypto.randomUUID(),geometry:{type:'Point',coordinates:gps},label:label.value,radius:Number(radius.value)});
      byId('map-help').textContent='Zona privada guardada.';
      await inbox();
    });
  };
}
async function communityGps(){
  if(!navigator.geolocation)throw Error('El navegador no ofrece geolocalización.');
  const {coords}=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,()=>reject(Error('No pudimos acceder a tu GPS.')), {timeout:12000}));
  return [coords.longitude,coords.latitude];
}
let followedZones;
if(window.L){
  map=L.map('map').setView([-38.2,-63.6],5);
  globalThis.roadTileLayer(L).addTo(map);
  layers=L.featureGroup().addTo(map);
  followedZones=L.layerGroup();
  L.control.layers({}, {'Zonas que seguís':followedZones},{collapsed:false}).addTo(map);
  map.on('click',({latlng})=>run(async()=>{
    if(!drawing)return;
    const gps=[latlng.lng,latlng.lat];
    if(drawing.kind==='follow'){
      drawing=null;
      chooseFollow(gps);
    }else{
      drawing.points.push(gps);
      byId('map-help').textContent=drawing.points.length+' puntos marcados.';
      if(byId('shape').value==='Point')await finishGeometry();
    }
  }));
}else byId('map-help').textContent='Mapa no disponible. Podés consultar la lista e ingresar coordenadas en el chat.';

async function reset(){
  scope=byId('scope').value;
  generation++;
  followedZones?.clearLayers();
  draft=null;drawing=null;editField=null;currentField=null;intention='auto';
  const url=new URL(location.href);
  if(scope==='armstrong')url.searchParams.set('scope',scope);else url.searchParams.delete('scope');
  history.replaceState(null,'',url);
  for(const id of ['messages','detail','choices','review','map-help','status','inbox','follows'])byId(id).replaceChildren();
  byId('review').hidden=true;byId('finish').hidden=true;byId('simulation').hidden=scope!=='armstrong';
  byId('locality').value=scope==='armstrong'?'Armstrong':'';
  byId('province').value=scope==='armstrong'?'Santa Fe':'';
  map?.setView(scope==='armstrong'?[-32.78,-61.83]:[-38.2,-63.6],scope==='armstrong'?12:5);
  message('¿Qué querés saber sobre el camino o qué situación querés informar?');
  await Promise.all([refresh(),inbox()]);
}
byId('scope').onchange=()=>run(reset);
byId('report').onclick=()=>{
  draft=null;editField=null;intention='report';byId('review').hidden=true;choose({},()=>{});
  message('Contame qué pasó y dónde.');byId('message').focus();
};
byId('consult').onclick=()=>{
  draft=null;editField=null;intention='consult';byId('review').hidden=true;choose({},()=>{});
  message('¿Qué camino, localidad o situación querés consultar?');byId('message').focus();
};
function isCommunityQuestion(value){
  const clean=normal(value);
  // «Hay un camión parado» es un reporte. «Hay avisos de…» y una
  // pregunta señalada con signos abren la consulta de la comunidad.
  return /^(?:¿|como esta|hay (?:avisos|reportes)|se puede |consulta\b|que avisos)/.test(clean)||
    /\?$/.test(clean)&&/^(?:hay |que |cuando |donde |cual )/.test(clean);
}
byId('chat').onsubmit=event=>{
  event.preventDefault();
  run(async()=>{
    if(!policy)throw Error('Esperá a que se cargue el catálogo.');
    const field=byId('message'), value=field.value.trim();
    if(!value)return;
    field.value='';
    showStatus('');
    message(value,'user');
    if(draft){await answer(value);return;}
    if(intention==='consult'||intention==='auto'&&isCommunityQuestion(value)){
      await consult(value);return;
    }
    draft=seed(value);intention='report';
    await advance();
  });
};
byId('example').onclick=()=>run(async()=>{
  const text='Hoy vi el camino hacia el paraje ficticio El Molino inundado. No se puede pasar y sigue ocurriendo.';
  message(text,'user');
  draft={...seed(text),geometry:{type:'LineString',coordinates:[[-61.84,-32.8],[-61.84,-32.76]]},severity:'Camino cortado',attachment:true};
  editField=null;
  await advance();
});
byId('address-search').onsubmit=event=>{
  event.preventDefault();
  run(async()=>{
    const version=generation;
    const query=byId('address-query').value.trim();
    const response=await fetch('/api/address?'+new URLSearchParams({q:query}));
    const found=await response.json();
    if(version!==generation)return;
    if(!response.ok)throw Error('El proveedor de direcciones no respondió.');
    const box=byId('address-results');
    box.replaceChildren(...found.map(result=>button(result.label,()=>{
      map?.setView(result.point,15);
      if(draft){draft.reference||=result.label.slice(0,300);byId('map-help').textContent='Verificá el lugar y marcá dónde ocurrió.';}
    })));
    if(!found.length)box.append(node('p','No encontré esa dirección. Podés usar el mapa o coordenadas.'));
  });
};
byId('filter').onclick=()=>run(()=>refresh());
byId('more').onclick=()=>run(()=>refresh(true));
byId('layer').onchange=renderMap;
byId('pin').onclick=()=>run(()=>{if(!draft)throw Error('Empezá el reporte en el chat.');draw('report');});
byId('finish').onclick=()=>run(finishGeometry);
byId('follow').onclick=()=>run(()=>draw('follow'));
byId('follow-gps').onclick=()=>run(async()=>{
  const version=generation,point=await communityGps();
  if(version===generation)chooseFollow(point);
});
byId('gps').onclick=()=>run(async()=>{
  if(!draft)throw Error('Empezá el reporte en el chat.');
  const prepared=draft,point=await communityGps();
  if(prepared!==draft)return;
  draft.geometry={type:'Point',coordinates:point};
  if(editField==='geometry')editField=null;
  await advance();
});
byId('photo').onchange=event=>run(async()=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file)return;
  if(!draft)throw Error('Empezá el reporte en el chat.');
  const prepared=draft,data=await encodePhoto(file);
  if(prepared!==draft)return;
  draft.photo=data;
  draft.attachment=true;
  if(editField==='attachment')editField=null;
  message('Foto adjuntada al borrador.');
  await advance();
});
byId('audio').onchange=event=>run(async()=>{
  const file=event.target.files[0];
  event.target.value='';
  if(!file)return;
  const version=generation,form=new FormData();
  form.set('file',file,file.name);
  showStatus('Transcribiendo audio…');
  const response=await fetch('/api/voz',{method:'POST',body:form});
  const data=await response.json();
  if(version!==generation)return;
  if(!response.ok)throw Error(data.error||'No pudimos transcribir el audio.');
  byId('message').value=data.text;
  showStatus('Revisá la transcripción y presioná Enviar.');
});
setInterval(()=>{if(!document.hidden)run(inbox);},45000);
const ready=reset();
ready.catch(error=>showStatus(error.message));
if(embedded)window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='enjambre-road-intake')return;
  const {mode,text,alertId}=event.data;
  if(!['report','context'].includes(mode)||typeof text!=='string')return;
  run(async()=>{
    await ready;
    if(mode==='report'){
      byId('report').click();
      byId('message').value=text.slice(0,1000);
      if(text.trim())byId('chat').requestSubmit();
    }else{
      if(typeof alertId==='string'&&alerts.some(alert=>alert.id===alertId)){
        await showDetail(alertId);
        byId('detail').scrollIntoView({block:'center'});
      }else byId('inbox').scrollIntoView({block:'center'});
      if(text.trim())byId('message').value=text.slice(0,1000);
    }
  });
});
