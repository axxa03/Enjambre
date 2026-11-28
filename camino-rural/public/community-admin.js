const get=id=>document.getElementById(id);
let rows=[],offset,token='',scope='real',region={},policy;
const severities=['Informativo','Precaución','Camino cortado'];
const item=(type,text)=>{
  const element=document.createElement(type);
  element.textContent=text;
  return element;
};
const tell=value=>{get('admin-status').textContent=value;};
function doAdmin(action){Promise.resolve().then(action).catch(error=>tell(error.message));}
async function api(params={},input){
  const response=await fetch('/api/community?'+new URLSearchParams({scope,mode:'admin',...params}),{
    method:input?'POST':'GET',headers:{Authorization:'Bearer '+token,...(input?{'Content-Type':'application/json'}:{})},
    body:input?JSON.stringify(input):undefined});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  return data;
}
function select(element,values,empty='Todas'){
  element.replaceChildren(new Option(empty,''),...values.map(value=>new Option(value,value)));
}
function render(){
  const requested=get('state').value;
  const shown=rows.filter(a=>(!get('category').value||a.category===get('category').value)&&(!get('severity').value||a.severity===get('severity').value)&&
    (!requested||requested===(a.hidden?'Oculto':a.status)));
  get('stats').textContent=shown.length+' avisos en esta selección · '+shown.filter(a=>a.status==='En revisión'&&!a.hidden).length+' en revisión · '+shown.filter(a=>a.status==='Vencido').length+' vencidos';
  get('results').replaceChildren(...shown.map(a=>{
    const li=item('li',''),button=item('button',a.locality+', '+a.province+' · '+a.subtype+' · '+a.status+(a.hidden?' · Oculto':''));
    button.onclick=()=>doAdmin(()=>detail(a.id));
    li.append(button);
    return li;
  }));
}
async function load(append=false){
  const data=await api({...region,...(append?{offset}:{})});
  if(!append){
    policy=data.policy;
    get('policy').value=JSON.stringify(policy,null,2);
    select(get('category'),Object.keys(policy.categories));
    select(get('severity'),severities);
    get('selection').replaceChildren();
  }
  rows=append?[...rows,...data.alerts]:data.alerts;
  offset=data.nextOffset;
  get('more').hidden=offset==null;
  get('moderation').hidden=false;get('settings').hidden=false;
  render();
}
const localDate=value=>new Intl.DateTimeFormat('es-AR',{timeZone:'America/Argentina/Buenos_Aires',dateStyle:'short',timeStyle:'short'}).format(value);
function labeled(text,field){const label=item('label',text);label.append(field);return label;}
async function detail(id){
  const alert=await api({id});
  const box=get('selection'), history=item('ul','');
  history.append(item('li','Reporte inicial · '+alert.reporter+' · '+localDate(alert.at)));
  for(const entry of alert.history)history.append(item('li',entry.kind+' · '+entry.actor+' · '+localDate(entry.at)+' · '+(entry.note??'')+(entry.source?' · '+entry.source:'')));
  const form=item('form',''), category=item('select',''), subtype=item('select',''), severity=item('select','');
  const note=item('input',''),source=item('input',''),hidden=item('input','');
  hidden.type='checkbox';hidden.checked=alert.hidden;
  note.maxLength=1000;source.maxLength=300;source.value=alert.verified??'';
  select(category,Object.keys(policy.categories),'Sin cambios');
  const fill=()=>select(subtype,policy.categories[category.value]??[],'Elegí un tipo');
  category.onchange=fill;fill();
  select(severity,severities,'Sin cambios');
  form.className='community-row';
  form.append(labeled('Categoría',category),labeled('Tipo',subtype),labeled('Gravedad',severity),labeled('Fuente externa',source),labeled('Motivo',note),labeled('Ocultar aviso',hidden),item('button','Guardar moderación'));
  form.onsubmit=event=>{
    event.preventDefault();
    doAdmin(async()=>{
      await api({id},{event:crypto.randomUUID(),category:category.value||null,subtype:subtype.value||null,severity:severity.value||null,source:source.value,hidden:hidden.checked,note:note.value});
      await load();await detail(id);tell('Moderación guardada.');
    });
  };
  box.replaceChildren(item('h3',alert.subtype),item('p',alert.description),item('p',alert.reference+' · '+alert.severity+' · '+alert.confidence),history,form);
}
for(const id of ['category','severity','state'])get(id).onchange=render;
get('more').onclick=()=>doAdmin(()=>load(true));
get('access').onsubmit=event=>{
  event.preventDefault();
  get('moderation').hidden=true;get('settings').hidden=true;
  token=get('token').value;scope=get('scope').value;
  region={province:get('province').value,locality:get('locality').value};
  tell('');
  doAdmin(load);
};
get('policy-form').onsubmit=event=>{
  event.preventDefault();
  doAdmin(async()=>{await api({},JSON.parse(get('policy').value));await load();tell('Configuración guardada.');});
};
