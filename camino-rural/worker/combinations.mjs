import {currentPolicy,activeLoads,bookingError,bookingResult,bookingRows,ensureBookings,expireBookings,noticeRecord,selectCompartment} from './bookings.mjs';
import {logisticsRoute,NoFeasibleRoute,RouteSearchLimit} from './planner.mjs';
import {configuredFuelReference} from './tariffs.mjs';
// Sólo sugerimos solicitudes dirigidas a este viajante. Su importe ya fue
// ofrecido por alguna de las partes; una simulación jamás cambia el acuerdo.
export async function combinationsApi(request,env,adminEconomics=false){
  const id=new URL(request.url).searchParams.get('trip'),owner=request.headers.get('X-Notebook');
  if(request.method!=='GET')return bookingError('Usá GET.',405);
  if((!owner&&!adminEconomics)||!id)return bookingError('Falta identificar el viaje.',400);
  const db=env.DB;await ensureBookings(db);
  const [authorized]=await bookingRows(db,"SELECT n.id FROM notices n LEFT JOIN notice_phases p ON n.id=p.id WHERE n.id=? AND (?=1 OR owner=?) AND kind='oferta' AND starts>? AND COALESCE(p.phase,'publicado') IN ('publicado','preparado')",id,Number(adminEconomics),owner,Date.now());
  if(!authorized)return bookingError('Viaje no disponible.',404);
  await expireBookings(db,Date.now());
  const policy=await currentPolicy(db);
  const trip=await noticeRecord(db,id);
  const rows=await bookingRows(db,'SELECT id,shipment,state,amount,sector FROM bookings WHERE trip=? ORDER BY amount DESC,id',id);
  const reserved=rows.filter(row=>activeLoads.includes(row.state));
  const confirmed=rows.filter(row=>activeLoads.includes(row.state)||['entregado','finalizado'].includes(row.state)).reduce((sum,row)=>sum+row.amount,0);
  const loads=await Promise.all(reserved.map(async row=>({...await noticeRecord(db,row.shipment),sector:row.sector})));
  const items=[];
  let projected=confirmed,sharedRoute=null;
  // Heurística por importe propuesto. Cada incorporación debe caber junto
  // a las anteriores y conservar sus ventanas. No garantiza el óptimo global.
  for(const row of rows.filter(r=>['negociación','pendiente de confirmación'].includes(r.state))){
    const order=await noticeRecord(db,row.shipment);
    let sector;
    try{sector=selectCompartment(trip,order,loads,policy);}catch{continue;}
    try{sharedRoute=await logisticsRoute(trip,[...loads,order],env);}
    catch(error){
      // Sólo se descarta el candidato si se comprobó la incompatibilidad.
      // Un fallo vial o una búsqueda incompleta también afectan la sugerencia.
      if(error instanceof NoFeasibleRoute)continue;
      if(error instanceof RouteSearchLimit)return bookingError(error.message,503);
      return bookingError('El proveedor vial no pudo verificar el conjunto de solicitudes.',503);
    }
    loads.push({...order,sector});items.push({id:row.id,label:order.detail,amount:row.amount,state:row.state});
    projected+=row.amount;
  }
  projected=Math.round(projected*100)/100;
  const result={items,confirmed,projected,minimum:trip.minimumFee,reaches:projected>=trip.minimumFee};
  // La proyección interna sólo se calcula al entrar por la ruta autenticada.
  if(adminEconomics){
    if(!sharedRoute){
      try{sharedRoute=await logisticsRoute(trip,loads,env);}
      catch{/* El resto de la sugerencia sigue disponible. */}
    }
    const vehicle=trip.vehicle;
    const reference=vehicle?configuredFuelReference(vehicle,policy,trip):null;
    result.economics=sharedRoute&&vehicle?{
      originalKm:sharedRoute.originalMeters/1000,modifiedKm:sharedRoute.modifiedMeters/1000,income:projected,
      vehicle:{label:vehicle.name||[vehicle.brand,vehicle.model].join(' '),fuel:vehicle.fuel,
        consumption:vehicle.litersPer100Km,price:reference?.price,reference},
    }:null;
  }
  return bookingResult(result);
}
