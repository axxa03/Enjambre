import {fetchRoadData} from './routes.mjs';
import {serviceStart} from './calendar.mjs';

export class RouteSearchLimit extends Error {}
export class NoFeasibleRoute extends Error {}

// Las ventanas se expresan como instantes UTC. El conversor de horarios del
// comercio las construye en hora argentina antes de invocar este módulo.
function scheduleStops(stops,matrix,start,end){
  let instant=start,meters=0;
  const arrivals=[start];
  for(let i=1;i<stops.length;i++){
    const a=stops[i-1].index,b=stops[i].index;
    const seconds=matrix.durations[a]?.[b],distance=matrix.distances[a]?.[b];
    if(!Number.isFinite(seconds)||seconds<0||!Number.isFinite(distance)||distance<0)return null;
    instant=Math.max(instant+seconds*1000,stops[i].opens??start);
    instant=serviceStart(instant,Math.min(stops[i].closes??end,end),stops[i].serviceMinutes??0,stops[i].hours);
    if(instant===null)return null;
    arrivals.push(instant);
    instant+=(stops[i].serviceMinutes??0)*60000;
    if(instant>Math.min(stops[i].closes??end,end))return null;
    instant=Math.max(instant,stops[i].departure??instant);
    meters+=distance;
  }
  return {stops,arrivals,meters,finishedAt:instant};
}

// Mantener primero la opción de menor distancia. Si bloquea una ventana
// posterior, probar otras posiciones sin alterar las paradas personales
// ni la precedencia entre los retiros y la entrega de cada pedido.
export function planStops(base,orders,matrix,start,end){
  const initial=scheduleStops(base,matrix,start,end);
  if(!initial)throw new NoFeasibleRoute('No hay un recorrido base verificable dentro del horario.');
  const insertions=orders.flatMap(order=>order.map((stop,index)=>({
    stop,pickups:index===order.length-1?order.slice(0,-1):[]
  })));
  // Sólo se limita el retroceso, nunca la cantidad de pedidos. Las rutas
  // que funcionan con la primera elección conservan el camino rápido.
  let alternativesRemaining=512;
  function complete(plan,depth){
    if(depth===insertions.length)return plan;
    const {stop,pickups}=insertions[depth];
    const stops=plan.stops;
    const first=Math.max(1,stops.findLastIndex(s=>pickups.includes(s))+1);
    const candidates=[];
    for(let i=first;i<stops.length;i++){
      const candidate=scheduleStops([...stops.slice(0,i),stop,...stops.slice(i)],matrix,start,end);
      if(candidate)candidates.push(candidate);
    }
    candidates.sort((a,b)=>a.meters-b.meters||a.finishedAt-b.finishedAt);
    for(const [index,candidate] of candidates.entries()){
      if(index>0&&alternativesRemaining--===0)
        throw new RouteSearchLimit('La planificación alcanzó el límite de búsqueda para estas ventanas.');
      const result=complete(candidate,depth+1);
      if(result)return result;
    }
    return null;
  }
  const route=complete(initial,0);
  if(!route)throw new NoFeasibleRoute('No se encontró una secuencia compatible con los horarios y caminos.');
  return route;
}

export async function logisticsRoute(trip,orders,env,matrices){
  const coords=[],index=new Map();
  function stop(point,label,extra={}){
    const key=point.join(',');
    if(!index.has(key)){index.set(key,coords.length);coords.push(point);}
    return {index:index.get(key),label,point,...extra};
  }
  const base=[stop(trip.tripStart,'Salida'),stop(trip.personalDestination,'Destino personal',{departure:trip.returnStarts,closes:trip.returnStarts??trip.ends})];
  if(trip.returnToStart)base.push(stop(trip.tripStart,'Regreso'));
  const grouped=orders.map(o=>[
    ...(o.pickups??[{point:o.pickup}]).map(p=>stop(p.point,p.name?'Retiro · '+p.name:'Retiro',{orderId:o.id,hours:p.hours,opens:Math.max(p.opens??o.starts,o.starts),closes:Math.min(p.closes??o.ends,o.ends),serviceMinutes:p.serviceMinutes??0})),
    stop(o.delivery,'Entrega',{orderId:o.id,opens:o.starts,closes:o.ends})
  ]);
  const provider=(env.OSRM_BASE_URL||'https://router.project-osrm.org').replace(/\/$/,'');
  const positions=coords.map(([lat,lon])=>lon+','+lat).join(';');
  const radiuses=coords.map(()=>75).join(';');
  const url=provider+'/table/v1/driving/'+positions+'?annotations=duration,distance&radiuses='+radiuses;
  let matrix=matrices?.get(url);
  // Las variantes con los mismos puntos pueden compartir una matriz durante
  // la petición. Cada variante comprueba sus ventanas por separado.
  if(!matrix){
    try{matrix=await fetchRoadData(url,'matriz');}
    catch{throw Error('El proveedor vial no pudo verificar distancias y horarios.');}
    matrices?.set(url,matrix);
  }
  if(matrix.code!=='Ok'||!matrix.distances||!matrix.durations)throw Error('Faltan distancias o tiempos verificados por caminos.');
  const original=planStops(base,[],matrix,trip.starts,trip.ends);
  const existing=planStops(base,grouped.slice(0,-1),matrix,trip.starts,trip.ends);
  const modified=planStops(base,grouped,matrix,trip.starts,trip.ends);
  // El incremento marginal describe el plan operativo. La tarifa se calcula
  // por separado contra la ruta personal en individualDistance.
  return {originalMeters:original.meters,modifiedMeters:modified.meters,extraMeters:Math.max(0,modified.meters-original.meters),
    marginalMeters:Math.max(0,modified.meters-existing.meters),durationMinutes:(modified.finishedAt-trip.starts)/60000,
    stops:modified.stops.map((s,i)=>({label:s.label,point:s.point,orderId:s.orderId,arrival:modified.arrivals[i]}))};
}
