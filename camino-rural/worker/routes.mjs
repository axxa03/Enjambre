// Usamos el mismo servidor para la geometría y las matrices de tiempos.
// Ante fallos, registrar sólo operación y estado: la URL contiene puntos privados.
export async function fetchRoadData(url,operation){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),20000);
  try{
    const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'Enjambre Rural demo (rutas rurales)'},signal:controller.signal});
    if(!response.ok){
      console.warn('Servicio vial',operation,'HTTP',response.status);
      throw Error('El proveedor vial no pudo verificar el recorrido.');
    }
    return await response.json();
  }catch(error){
    console.warn('Consulta vial fallida',operation,error.name);
    throw error;
  }finally{clearTimeout(timer);}
}

// El servicio de caminos devuelve una geometría recorrible; la proximidad
// geométrica por sí sola no prueba acceso por camino ni un desvío facturable.
export async function roadRoute(request,env){
  const coords=new URL(request.url).searchParams.get('points');
  if(request.method!=='GET'||!coords||coords.length>16000)return Response.json({error:'Recorrido inválido.'},{status:400});
  const stops=coords.split(';');
  const valid=stops.length>=2&&stops.every(pair=>{
    if(!/^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(pair))return false;
    const [longitude,latitude]=pair.split(',').map(Number);
    return Math.abs(longitude)<=180&&Math.abs(latitude)<=90;
  });
  if(!valid)return Response.json({error:'Revisá las coordenadas del recorrido.'},{status:400});
  // Solo el operador configura el proveedor. El navegador envía coordenadas,
  // jamás una URL. Los 75 m conservan el ajuste a caminos de la demo original.
  const provider=env.OSRM_BASE_URL||'https://router.project-osrm.org';
  try{
    const url=new URL(provider.replace(/\/$/,'')+'/route/v1/driving/'+coords);
    url.search=new URLSearchParams({overview:'full',geometries:'geojson',radiuses:stops.map(()=>75).join(';')});
    const data=await fetchRoadData(url,'ruta'),route=data.routes?.[0];
    if(data.code==='Ok'&&route?.geometry?.type==='LineString'&&Array.isArray(route.geometry.coordinates)&&route.geometry.coordinates.length>=2&&route.geometry.coordinates.every(c=>Array.isArray(c)&&c.length>=2&&Number.isFinite(c[0])&&Number.isFinite(c[1])&&Math.abs(c[0])<=180&&Math.abs(c[1])<=90)&&Number.isFinite(route.distance)&&route.distance>=0&&Number.isFinite(route.duration)&&route.duration>=0)
        return Response.json({route},{headers:{'Cache-Control':'no-store'}});
  }catch{/* Un proveedor caído nunca se reemplaza por una línea recta tarifada. */}
  return Response.json({error:'OSRM no pudo verificar el recorrido por caminos.'},{status:503});
}

// Consulta explícita, sin autocompletado. Solo se envía la dirección buscada.
export async function addressSearch(request,env){
  const query=new URL(request.url).searchParams.get('q')?.trim();
  if(request.method!=='GET'||!query||query.length>200)return Response.json([],{status:400});
  try{
    const url=new URL(env.GEOCODER_URL||'https://nominatim.openstreetmap.org/search');
    url.search=new URLSearchParams({q:query,format:'jsonv2',countrycodes:'ar',limit:'5'});
    const response=await fetch(url,{headers:{'User-Agent':'CaminoRural/1.0 (rural logistics demo)','Accept-Language':'es'},signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error();
    const rows=await response.json();
    return Response.json(rows.slice(0,5).map(r=>({label:r.display_name,point:[Number(r.lat),Number(r.lon)]}))
      .filter(r=>r.label&&r.point.every(Number.isFinite)),{headers:{'Cache-Control':'private, max-age=3600'}});
  }catch{return Response.json([],{status:503});}
}
export function fuelCost(litersPer100Km,pricePerLiter,extraKm){
  if(![litersPer100Km,pricePerLiter].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(extraKm)||extraKm<0)throw Error('Faltan datos de combustible o distancia.');
  return litersPer100Km/100*pricePerLiter*extraKm;
}
