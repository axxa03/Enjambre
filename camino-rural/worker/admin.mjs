import {ensureBookings,currentPolicy,bookingRows,bookingResult,bookingError} from './bookings.mjs';
import {validatePolicy} from './tariffs.mjs';

// Protección independiente del alias público. El secreto llega del entorno y
// se mantiene en memoria durante la visita; no se inserta en el HTML ni URLs.
export function isLogisticsAdmin(request,env){
  const token=request.headers.get('Authorization')??'';
  return Boolean(env.LOGISTICS_ADMIN_TOKEN&&token==='Bearer '+env.LOGISTICS_ADMIN_TOKEN);
}

export async function adminApi(request,env){
  if(!isLogisticsAdmin(request,env))return bookingError('Se requiere acceso administrativo.',403);
  const db=env.DB;await ensureBookings(db);
  if(request.method==='POST'){
    let policy;
    try{const input=await request.json();
      input.fuelReferences??={};
      for(const type of Object.keys(input.fuelPrices??{}))input.fuelReferences[type]??={scope:'ejemplo',source:'Carga manual de ejemplo',date:new Date().toISOString().slice(0,10),manual:true};
      policy=validatePolicy(input);}catch(e){return bookingError(e.message);}
    const value=JSON.stringify(policy);
    await db.batch([db.prepare('INSERT INTO logistics_policy VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').bind(value),
      db.prepare('INSERT INTO policy_events(at,value) VALUES(?,?)').bind(Date.now(),value)]);
  }else if(request.method!=='GET')return bookingError('Método inválido.',405);
  const tables=await bookingRows(db,"SELECT name FROM sqlite_master WHERE type='table'");
  const exists=name=>tables.some(t=>t.name===name);
  // Ni siquiera el panel de auditoría necesita revelar credenciales de navegador.
  const profiles=exists('browser_profiles')?await bookingRows(db,'SELECT alias FROM browser_profiles ORDER BY alias'):[];
  const notices=exists('notices')?await bookingRows(db,'SELECT id,kind,origin,destination,starts,ends,kg,detail FROM notices ORDER BY starts DESC'):[];
  const operations=await bookingRows(db,'SELECT id,trip,shipment,state,amount,expires,sector,event,updated,plan FROM bookings ORDER BY updated DESC');
  const history=await bookingRows(db,'SELECT booking,state,amount,event,at FROM booking_events ORDER BY id DESC');
  const errors=await bookingRows(db,'SELECT trip,shipment,message,at FROM matching_errors ORDER BY id DESC');
  const matches=await bookingRows(db,'SELECT trip,shipment,at FROM match_events ORDER BY at DESC');
  const policyHistory=await bookingRows(db,'SELECT at,value FROM policy_events ORDER BY id DESC');
  return bookingResult({matches,policyHistory,policy:await currentPolicy(db),profiles,notices,operations,history,errors,
    metrics:{coincidenciasDetectadas:matches.length,usuarios:profiles.length,viajes:notices.filter(n=>n.kind==='oferta').length,pedidos:notices.filter(n=>n.kind==='pedido').length,
      solicitudes:operations.length,cancelaciones:history.filter(e=>e.state==='cancelado').length,incidencias:history.filter(e=>e.state==='incidencia').length,
      liquidadoSimulado:operations.filter(o=>o.state==='finalizado').reduce((sum,o)=>sum+o.amount,0)}});
}
