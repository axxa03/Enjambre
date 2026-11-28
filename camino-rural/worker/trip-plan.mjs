import {bookingRows,bookingResult,bookingError,ensureBookings,noticeRecord,activeLoads,currentPolicy} from './bookings.mjs';
import {logisticsRoute,NoFeasibleRoute,RouteSearchLimit} from './planner.mjs';
import {roadRoute} from './routes.mjs';

// El plano completo contiene accesos privados de varios vecinos. El viajante
// ve todas las paradas; cada vecino recibe únicamente las propias y su ETA.
export function sharedPickups(stops,orders){
  const result=[],byId=new Map(orders.map(o=>[o.id,o.detail]));
  for(const stop of stops){
    if(!stop.label.startsWith('Retiro')){result.push(stop);continue;}
    const item={orderId:stop.orderId,detail:byId.get(stop.orderId),arrival:stop.arrival};
    const last=result.at(-1);
    // Visitas consecutivas al mismo acceso comparten una parada física.
    // Se conserva la hora individual si el comercio tiene ventanas distintas.
    if(last?.items&&last.point.every((v,i)=>v===stop.point[i]))last.items.push(item);
    else result.push({...stop,items:[item]});
  }
  return result;
}
export async function tripPlanApi(request,env){
  const owner=request.headers.get('X-Notebook'),url=new URL(request.url),id=url.searchParams.get('trip');
  if(request.method!=='GET'||!owner||!id)return bookingError('Consulta de recorrido inválida.');
  const db=env.DB;await ensureBookings(db);
  const [access]=await bookingRows(db,`SELECT n.owner=? AS driver,EXISTS(SELECT 1 FROM bookings b WHERE b.trip=n.id AND b.neighbor=? AND b.state IN ('confirmado','retiro pendiente','retirado','en tránsito','incidencia','entregado','finalizado')) AS participant FROM notices n WHERE id=? AND kind='oferta'`,owner,owner,id);
  if(!access||!access.driver&&!access.participant)return bookingError('Recorrido no disponible.',404);
  const trip=await noticeRecord(db,id);
  const rows=await bookingRows(db,'SELECT shipment,state,amount,sector,neighbor,version FROM bookings WHERE trip=? ORDER BY rowid',id);
  const active=rows.filter(b=>activeLoads.includes(b.state)),orders=await Promise.all(active.map(b=>noticeRecord(db,b.shipment)));
  const key=JSON.stringify([trip.starts,trip.ends,trip.returnStarts??null,active.map(b=>[b.shipment,b.version])]);
  const [cached]=await bookingRows(db,'SELECT value FROM trip_plans WHERE trip=? AND revision=?',id,key);
  let plan=cached?JSON.parse(cached.value):null;
  if(!plan){
    try{
      plan=await logisticsRoute(trip,orders,env);
      // Si la red cambia o falla, el usuario puede volver a consultar; nunca
      // se reutiliza la ruta de un conjunto cancelado o modificado.
      const positions=plan.stops.map(s=>s.point[1]+','+s.point[0]).join(';');
      const response=await roadRoute(new Request('https://internal/api/route?points='+encodeURIComponent(positions)),env);
      plan.geometry=response.ok?(await response.json()).route.geometry:null;
      // Una ruta sin geometría permite mostrar horarios, pero debe reintentarse.
      if(plan.geometry)await db.prepare('INSERT INTO trip_plans VALUES(?,?,?) ON CONFLICT(trip) DO UPDATE SET revision=excluded.revision,value=excluded.value').bind(id,key,JSON.stringify(plan)).run();
    }catch(error){
      if(error instanceof RouteSearchLimit)return bookingError(error.message,503);
      if(error instanceof NoFeasibleRoute)return bookingError(error.message,409);
      return bookingError('El proveedor no pudo verificar la ruta actual. Volvé a consultar.',503);
    }
  }
  if(!access.driver){
    const own=new Set(rows.filter(b=>b.neighbor===owner).map(b=>b.shipment));
    return bookingResult({stops:plan.stops.filter(s=>own.has(s.orderId))});
  }
  const kg=orders.reduce((n,o)=>n+o.kg,0),volume=orders.reduce((n,o)=>n+o.volume,0);
  const income=rows.filter(b=>activeLoads.includes(b.state)||['entregado','finalizado'].includes(b.state)).reduce((n,b)=>n+b.amount,0);
  return bookingResult({...plan,stops:sharedPickups(plan.stops,orders),corridorRadiusKm:(await currentPolicy(db)).corridorKm,baseGeometry:trip.baseGeometry,minimum:trip.minimumFee,income,usedKg:kg,totalKg:trip.kg,usedVolume:volume,totalVolume:trip.volume});
}
import {roadRoute} from './routes.mjs';
