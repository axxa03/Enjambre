import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import './build-demo.mjs';

process.env.CAMINO_DEMO_DB=':memory:';
const {DB}=await import('./demo-db.mjs');
const {default:worker}=await import('../dist/server/index.js');
const source=await (await worker.fetch(new Request('https://local/community.js'),{DB})).text();
const html=readFileSync('public/community.html','utf8');
const documentIds=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(match=>match[1]));
class Element {
  value=''; hidden=false; children=[]; dataset={};
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;this.text='';}
  add(child){this.append(child);}
  querySelector(selector){
    const value=selector.match(/"([^"]+)"/)?.[1];
    const label={Point:'Punto',LineString:'Tramo',Polygon:'Área'}[value];
    return label?{textContent:label}:null;
  }
  set textContent(text){this.text=text;this.children=[];}
  get textContent(){return [this.text,...this.children.map(child=>child.textContent)].filter(Boolean).join('\n');}
  setAttribute(){}
  addEventListener(type,fn){this['on'+type]=fn;}
  focus(){}
}
const request=(path,options)=>worker.fetch(new Request(new URL(path,'https://local'),options),{DB});
let serial=0;
async function session(){
  const elements=new Map();
  const get=id=>{
    assert(documentIds.has(id),'Control inexistente en la página: '+id);
    if(!elements.has(id))elements.set(id,new Element());
    return elements.get(id);
  };
  get('layer').value='all';
  // Ejecutar los handlers servidos al navegador con el Worker y SQLite reales.
  // Sólo se sustituyen el DOM, el GPS y el mapa, que no intervienen al escribir.
  const notebook=crypto.randomUUID();
  vm.runInNewContext(source,{document:{getElementById:get,createElement:()=>new Element()},
    Option:Element,history:{replaceState(){}},location:{href:'https://local/caminos'},
    localStorage:{getItem:()=>notebook,setItem(){}},setInterval(){},window:{},crypto,URL,URLSearchParams,fetch:request});
  const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
  await tick();
  async function send(value){
    get('message').value=value;
    get('chat').onsubmit({preventDefault(){}});
    await tick();
    assert.equal(get('status').textContent,'','Error en el chat tras «'+value+'»');
  }
  const own=async()=> (await (await request('/api/community?mode=context',{headers:{'X-Notebook':notebook}})).json()).alerts;
  return {get,send,own};
}
const alertCases=[
 ['Inundación','camino','Inundación','Camino cortado','Hay agua por todos lados, el camino está inundado y no se puede pasar'],
 ['Barro','camino','Barro','Precaución','Está todo embarrado pero se pasa despacio'],
 ['Pozos','camino','Pozos','Precaución','Vi unos pozos grandes y hay que ir despacio'],
 ['Huellas','camino','Huellones','Precaución','Quedaron huellones y cuesta circular'],
 ['Derrumbe','camino','Desmoronamiento','Camino cortado','Se vino abajo la barranca y no hay paso'],
 ['Corte','camino','Camino cortado','Camino cortado','Cortaron el camino, no dejan pasar a nadie'],
 ['Pesados','camino','Dificultad para vehículos pesados','Precaución','Los camiones no pasan por el barro, los autos sí'],
 ['Puente roto','infraestructura','Puente dañado','Camino cortado','Se rompió el puente y no se puede cruzar'],
 ['Alcantarilla','infraestructura','Alcantarilla tapada','Precaución','La alcantarilla está obstruida y se pasa con cuidado'],
 ['Puente con agua','infraestructura','Puente inundado','Camino cortado','El agua tapó el puente y no hay paso'],
 ['Obra','infraestructura','Obra','Informativo','Hay obras señalizadas y se circula normalmente'],
 ['Mantenimiento','infraestructura','Mantenimiento','Informativo','Están haciendo mantenimiento pero el camino está libre'],
 ['Tranquera','infraestructura','Acceso cerrado','Camino cortado','Cerraron la tranquera y no se puede entrar'],
 ['Choque','circulacion','Accidente','Precaución','Chocaron dos autos y el tránsito pasa despacio'],
 ['Encajado','circulacion','Vehículo encajado','Precaución','Se encajó un tractor y quedó un carril libre'],
 ['Máquinas','circulacion','Maquinaria trabajando','Precaución','Una motoniveladora está trabajando y se pasa con cuidado'],
 ['Detenido','circulacion','Vehículo detenido','Precaución','Hay un camión parado en la banquina y conviene ir despacio'],
 ['Granizo','clima','Granizo','Precaución','Está cayendo piedra y hay que manejar con cuidado'],
 ['Niebla','clima','Niebla','Precaución','Hay neblina espesa, apenas se ve'],
 ['Otro','otros','Otro','Precaución','Hay un enjambre de abejas en el acceso y conviene pasar con cuidado']
];
const rows=async()=> (await (await request('/api/community')).json()).alerts;
const failures=[];
for(const [label,category,subtype,level,phrasing] of alertCases){
  serial++;
  const {get,send,own}=await session();
  const lat=(-31-serial*.05).toFixed(3),lon=(-60-serial*.05).toFixed(3);
  const region=serial%2===0?'Armstrong, Santa Fe':'Río Cuarto, Córdoba';
  const subject=serial%3===0?'el acceso al campo '+serial:'el camino hacia el campo '+serial;
  const coordinates=(serial===5||serial===9)?' desde '+lat+', '+lon+' hasta '+(Number(lat)+.01).toFixed(3)+', '+lon:lat+', '+lon;
  const report=serial===4?phrasing+' en '+subject+'.':phrasing+' en '+subject+', localidad '+region+'. Lo vi recién y sigue igual. GPS '+coordinates+'.'+(serial===20?' Es otro tipo de aviso.':'');
  try{
    const before=(await rows()).length;
    await send(report);
    if(serial===4){
      assert.match(get('messages').textContent,/qué localidad/i);
      await send('Es en Armstrong, Santa Fe. Lo vi hace 10 minutos y sigue igual. GPS '+coordinates+'.');
    }
    assert.match(get('messages').textContent,/adjuntar una foto/, 'Sigue pidiendo un dato que ya recibió o no clasificó');
    await send('Sin foto, gracias');
    assert.equal(get('review').hidden,false,'Debe mostrar la ficha antes de publicar');
    assert(get('review').textContent.includes(subtype),'Debe identificar '+subtype);
    assert(get('review').textContent.includes(level),'Debe identificar '+level);
    assert.equal((await rows()).length,before,'La revisión no publica');
    await send('Sí');
    assert.equal((await rows()).length,before,'Una afirmación ambigua no publica');
    await send('Confirmo la publicación');
    const published=(await own()).filter(row=>row.description===report);
    assert.equal(published.length,1,'Debe aparecer exactamente un aviso persistido');
    const [saved]=published;
    assert.equal(saved.category,category);
    assert.equal(saved.subtype,subtype);
    assert.equal(saved.severity,level);
    assert.equal(saved.locality,serial===4||serial%2===0?'Armstrong':'Río Cuarto');
    assert.equal(saved.geometry.type,serial===5||serial===9?'LineString':'Point');
    assert.equal(saved.status,'Reportado');
    console.log('OK '+serial+' '+label);
  }catch(error){failures.push(label+': '+error.message);console.log('FALLÓ '+serial+' '+label+' · '+error.message.split('\n')[0]);}
}
assert.deepEqual(failures,[],'Escenarios fallidos: '+failures.length+'/'+alertCases.length);
