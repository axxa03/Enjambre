import {currentPolicy,activeLoads,bookingError,bookingResult,bookingRows,ensureBookings,expireBookings,noticeRecord,selectCompartment} from './bookings.mjs';
import {logisticsRoute} from './planner.mjs';

// Sólo sugerimos solicitudes dirigidas a este viajante. Su importe ya fue
// ofrecido por alguna de las partes; una simulación jamás cambia el acuerdo.
export async function combinationsApi(request,env){
  const id=new URL(request.url).searchParams.get('trip'),owner=request.headers.get('X-Notebook');
  if(request.method!=='GET')return bookingError('Usá GET.',405);
  if(!owner||!id)return bookingError('Falta identificar el viaje.',400);
  const db=env.DB;await ensureBookings(db);
  const [authorized]=await bookingRows(db,"SELECT n.id FROM notices n LEFT JOIN notice_phases p ON n.id=p.id WHERE n.id=? AND owner=? AND kind='oferta' AND starts>? AND COALESCE(p.phase,'publicado') IN ('publicado','preparado')",id,owner,Date.now());
  if(!authorized)return bookingError('Viaje no disponible.',404);
  await expireBookings(db,Date.now());
  const policy=await currentPolicy(db);
  const trip=await noticeRecord(db,id);
  const rows=await bookingRows(db,'SELECT id,shipment,state,amount,sector FROM bookings WHERE trip=? ORDER BY amount DESC,id',id);
  const reserved=rows.filter(row=>activeLoads.includes(row.state));
  const confirmed=rows.filter(row=>activeLoads.includes(row.state)||['entregado','finalizado'].includes(row.state)).reduce((sum,row)=>sum+row.amount,0);
  const loads=await Promise.all(reserved.map(async row=>({...await noticeRecord(db,row.shipment),sector:row.sector})));
  const items=[];
  let projected=confirmed;
  // Heurística por importe propuesto. Cada incorporación debe caber junto
  // a las anteriores y conservar sus ventanas. No garantiza el óptimo global.
  for(const row of rows.filter(r=>['negociación','pendiente de confirmación'].includes(r.state))){
    const order=await noticeRecord(db,row.shipment);
    let sector;
    try{sector=selectCompartment(trip,order,loads,policy);}catch{continue;}
    try{await logisticsRoute(trip,[...loads,order],env);}
    catch(error){
      if(error.message==='No se encontró una secuencia compatible con los horarios y caminos.')continue;
      return bookingError('El proveedor vial no pudo verificar el conjunto de solicitudes.',503);
    }
    loads.push({...order,sector});items.push({id:row.id,label:order.detail,amount:row.amount,state:row.state});
    projected+=row.amount;
  }
  projected=Math.round(projected*100)/100;
  return bookingResult({items,confirmed,projected,minimum:trip.minimumFee,reaches:projected>=trip.minimumFee});
}
