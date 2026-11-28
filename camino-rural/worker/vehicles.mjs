import {profiles} from './vehicle-presets.mjs';
import {cargoClasses,validConditions} from './cargo.mjs';
const fleetError=(message,status=400)=>Response.json({error:message},{status});
// Los datos técnicos los declara el titular. El servidor valida la ficha antes
// de guardarla; nunca completa consumo, pesos ni medidas con valores de catálogo.
const vehicleTypes=['automóvil','pick-up','camioneta','suv','furgón','utilitario','camión','motocicleta','otro'];
const fleetText=v=>typeof v==='string'&&v.trim().length>0&&v.length<=150;
export const positiveMeasure=v=>Number.isFinite(v)&&v>0;

function validateVehicle(v){
  if(!v||![v.brand,v.model,v.fuel].every(fleetText)||!vehicleTypes.includes(v.type))return 'Revisá marca, modelo, combustible y tipo.';
  if(![v.litersPer100Km,v.maxKg,v.volumeM3].every(positiveMeasure))return 'Consumo, peso máximo y volumen deben ser positivos.';
  if(![v.lengthM,v.widthM,v.heightM].every(positiveMeasure))return 'Indicá las tres dimensiones en metros.';
  if(v.year!=null&&(!Number.isInteger(v.year)||v.year<1885||v.year>new Date().getUTCFullYear()+1))return 'Revisá el año.';
  if(v.name!=null&&!fleetText(v.name))return 'Revisá el nombre identificador.';
  if(!Array.isArray(v.restrictions)||!v.restrictions.every(fleetText))return 'Revisá las restricciones.';
  if(!Array.isArray(v.compartments)||!v.compartments.length)return 'Indicá al menos un compartimento.';
  if(v.equipment!=null&&!validConditions(v.equipment))return 'Revisá el equipamiento declarado.';
  if(v.excludedCargo!=null&&(!Array.isArray(v.excludedCargo)||!v.excludedCargo.every(c=>cargoClasses.includes(c))))return 'Revisá las categorías que excluye el vehículo.';
  const names=new Set();
  for(const c of v.compartments){
    if(!c||!fleetText(c.name)||names.has(c.name)||![c.maxKg,c.volumeM3].every(positiveMeasure))return 'Revisá nombres y capacidades de los compartimentos.';
    // Las fichas anteriores tienen solo kg y volumen. Si el titular aporta
    // medidas útiles, exigimos las tres para comprobar el encaje al reservar.
    const axes=['lengthM','widthM','heightM'];
    if(axes.some(axis=>c[axis]!==undefined)){
      if(!axes.every(axis=>positiveMeasure(c[axis])))return 'Indicá las tres dimensiones útiles de '+c.name+' o dejalas sin especificar.';
      const inside=axes.map(axis=>c[axis]).sort((a,b)=>a-b);
      const outside=axes.map(axis=>v[axis]).sort((a,b)=>a-b);
      if(inside.some((length,i)=>length>outside[i]))return 'Las dimensiones de '+c.name+' exceden las del vehículo.';
    }
    names.add(c.name);
  }
}

// Un sector cerrado también puede llevar equipaje propio: consume capacidad
// global aunque no aporte espacio disponible para pedidos.
export function remainingCapacity(vehicle,loads){
  if(!Array.isArray(loads)||loads.length!==vehicle.compartments.length)throw Error('Declarar la carga y disponibilidad de cada compartimento.');
  let usedKg=0,usedVolume=0,openKg=0,openVolume=0;
  for(const c of vehicle.compartments){
    const load=loads.find(item=>item?.name===c.name);
    if(!load||typeof load.available!=='boolean'||![load.kg,load.volumeM3].every(v=>Number.isFinite(v)&&v>=0)||load.kg>c.maxKg||load.volumeM3>c.volumeM3)throw Error('Carga inválida en '+c.name+'.');
    usedKg+=load.kg;usedVolume+=load.volumeM3;
    if(load.available){openKg+=c.maxKg-load.kg;openVolume+=c.volumeM3-load.volumeM3;}
  }
  if(usedKg>vehicle.maxKg||usedVolume>vehicle.volumeM3)throw Error('La carga existente supera el límite del vehículo.');
  return {kg:Math.min(openKg,vehicle.maxKg-usedKg),volumeM3:Math.min(openVolume,vehicle.volumeM3-usedVolume)};
}

export async function readOwnedVehicle(db,owner,id){
  const {results}=await db.prepare('SELECT profile FROM vehicles WHERE owner=? AND id=?').bind(owner,id).all();
  return results.length?JSON.parse(results[0].profile):null;
}

// Vista previa y publicación comparten la regla. Publicar vuelve a leer la
// ficha porque se puede editar desde otra pestaña después de abrir el borrador.
export function offerCapacity(vehicle,loads,kg){
  const free=remainingCapacity(vehicle,loads);
  if(!positiveMeasure(kg)||kg>free.kg||free.volumeM3<=0)throw Error('El espacio ofrecido supera la capacidad libre.');
  return free;
}

// Los perfiles genéricos aportan el consumo de referencia. La capacidad sale
// del espacio libre declarado para este viaje y nunca de una ficha ficticia.
export async function resolveOfferVehicle(db,owner,{vehicleType,vehicleId,loads,kg,availableVolumeM3}){
  if(vehicleType!==undefined){
    if(typeof vehicleType!=='string'||!Object.hasOwn(profiles,vehicleType)||!positiveMeasure(kg)||!positiveMeasure(availableVolumeM3))
      throw Error('Indicá el tipo de vehículo, los kilos y el volumen libres.');
    const profile=profiles[vehicleType];
    const name='Espacio disponible';
    const vehicle={name,fuel:profile.fuel,litersPer100Km:profile.consumption,maxKg:kg,volumeM3:availableVolumeM3,
      compartments:[{name,maxKg:kg,volumeM3:availableVolumeM3}],restrictions:[]};
    return {vehicle,loads:[{name,available:true,kg:0,volumeM3:0}]};
  }
  const vehicle=typeof vehicleId==='string'&&owner?await readOwnedVehicle(db,owner,vehicleId):null;
  if(!vehicle)throw Object.assign(Error('Indicá si vas en auto, chata o camión.'),{status:404});
  return {vehicle,loads};
}

export async function vehicles(request,env,capacityOnly=false){
  const owner=request.headers.get('X-Notebook');
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(owner||''))return fleetError('Falta el perfil del navegador.',401);
  if(capacityOnly&&request.method!=='POST')return fleetError('Método no admitido.',405);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS vehicles(owner TEXT NOT NULL,id TEXT NOT NULL,profile TEXT NOT NULL,PRIMARY KEY(owner,id))').bind().run();
  if(request.method==='POST'){
    let input;
    try{input=await request.json();}catch{return fleetError('Ficha inválida.');}
    if(!input||((!capacityOnly||input.vehicleType===undefined)&&(typeof input.id!=='string'||!/^[a-f0-9-]{36}$/.test(input.id))))return fleetError('Identificador de vehículo inválido.');
    if(capacityOnly){
      try{
        const {vehicle,loads}=await resolveOfferVehicle(env.DB,owner,{...input,vehicleId:input.id});
        const free=offerCapacity(vehicle,loads,input.kg);
        return Response.json({free,maxKg:vehicle.maxKg,volumeM3:vehicle.volumeM3},{headers:{'Cache-Control':'no-store'}});
      }catch(error){return fleetError(error.message,error.status);}
    }
    const issue=validateVehicle(input.vehicle);
    if(issue)return fleetError(issue);
    await env.DB.prepare('INSERT INTO vehicles VALUES(?,?,?) ON CONFLICT(owner,id) DO UPDATE SET profile=excluded.profile').bind(owner,input.id,JSON.stringify(input.vehicle)).run();
  }else if(request.method!=='GET')return fleetError('Método no admitido.',405);
  const result=await env.DB.prepare('SELECT id,profile FROM vehicles WHERE owner=? ORDER BY rowid').bind(owner).all();
  return Response.json({vehicles:result.results.map(row=>({id:row.id,vehicle:JSON.parse(row.profile)}))},{headers:{'Cache-Control':'no-store'}});
}
