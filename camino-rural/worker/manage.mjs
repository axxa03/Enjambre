import {checkDeclaration} from './cargo.mjs';
import {currentPolicy,bookingRows,bookingError,bookingResult,ensureBookings} from './bookings.mjs';

export async function manageNotice(request,env){
  if(request.method!=='POST')return bookingError('Usá POST.',405);
  const owner=request.headers.get('X-Notebook');
  if(!owner)return bookingError('Falta tu perfil.',401);
  let n;try{n=await request.json();}catch{return bookingError('Solicitud inválida.');}
  const db=env.DB;await ensureBookings(db);
  const [notice]=await bookingRows(db,'SELECT * FROM notices WHERE id=? AND owner=?',n?.id??null,owner);
  if(!notice)return bookingError('Aviso no disponible.',404);
  const [row]=await bookingRows(db,'SELECT phase FROM notice_phases WHERE id=?',n.id);
  const current=row?.phase??'publicado',trip=notice.kind==='oferta';
  const relation=trip?'trip':'shipment';
  if(n.action==='declarar carga'){
    if(trip||current!=='publicado')return bookingError('Este aviso no admite una declaración de carga.');
    let cargo;try{cargo=checkDeclaration(n.cargo,await currentPolicy(db));}catch(e){return bookingError(e.message);}
    // Completar una ficha antigua sólo antes de que el viajante tome el pedido.
    // Las solicitudes pendientes se vuelven a evaluar cuando se confirman.
    const change=await db.prepare(`UPDATE notice_capacity SET details=json_set(details,'$.cargo',json(?))
      WHERE notice_id=? AND json_extract(details,'$.cargo') IS NULL AND
      NOT EXISTS(SELECT 1 FROM bookings WHERE shipment=? AND state IN ('confirmado','retiro pendiente','retirado','en tránsito','incidencia','entregado','finalizado'))
      AND NOT EXISTS(SELECT 1 FROM notice_phases WHERE id=? AND phase<>'publicado')`).bind(JSON.stringify(cargo),n.id,n.id,n.id).run();
    if(!(change.meta?.changes??change.changes))return bookingError('El pedido ya cambió. Actualizá el panel.',409);
  }else if(n.action==='minimum'){
    if(!trip||!Number.isFinite(n.minimumFee)||n.minimumFee<0||['cancelado','finalizado'].includes(current))return bookingError('Mínimo inválido para este viaje.');
    await db.prepare("UPDATE notice_capacity SET details=json_set(details,'$.minimumFee',?) WHERE notice_id=?").bind(n.minimumFee,n.id).run();
  }else if(n.action==='editar'){
    const start=Date.parse(n.start+':00-03:00'),end=Date.parse(n.end+':00-03:00');
    const valid=(t,s)=>Number.isFinite(t)&&new Date(t-10800000).toISOString().slice(0,16)===s;
    if(!valid(start,n.start)||!valid(end,n.end)||end<start||end<Date.now()||typeof n.detail!=='string'||!n.detail.trim()||n.detail.length>250)return bookingError('Revisá descripción, fecha y horario.');
    const change=await db.prepare(`UPDATE notices SET starts=?,ends=?,detail=? WHERE id=? AND owner=? AND
      NOT EXISTS(SELECT 1 FROM notice_phases WHERE id=? AND phase<>'publicado') AND
      NOT EXISTS(SELECT 1 FROM bookings WHERE ${relation}=? AND state NOT IN ('rechazado','vencido','liberado','cancelado'))`).bind(start,end,n.detail.trim(),n.id,owner,n.id,n.id).run();
    if(!(change.meta?.changes??change.changes))return bookingError('Resolvé las solicitudes antes de cambiar el horario.',409);
  }else{
    const next={preparar:'preparado',iniciar:'en curso',finalizar:'finalizado',cancelar:'cancelado'}[n.action];
    const allowed={preparar:['publicado'],iniciar:['preparado'],finalizar:['en curso'],cancelar:['publicado','preparado']}[n.action];
    if(!next||!allowed.includes(current)||(!trip&&n.action!=='cancelar'))return bookingError('Transición no permitida.');
    // Las acciones irreversibles no pueden dejar pedidos en custodia o
    // solicitudes pendientes. El chequeo se evalúa dentro de la escritura.
    const mustClose=['finalizar','cancelar'].includes(n.action);
    const result=await db.prepare(`INSERT INTO notice_phases(id,phase) SELECT ?,?
      WHERE COALESCE((SELECT phase FROM notice_phases WHERE id=?),'publicado')=?
      AND NOT EXISTS(SELECT 1 FROM bookings WHERE ${relation}=? AND
        (state IN ('negociación','pendiente de confirmación') OR (? AND state NOT IN ('rechazado','vencido','liberado','cancelado','finalizado'))))
      ON CONFLICT(id) DO UPDATE SET phase=excluded.phase`).bind(n.id,next,n.id,current,n.id,mustClose?1:0).run();
    if(!(result.meta?.changes??result.changes))return bookingError('El viaje cambió o quedan solicitudes por resolver.',409);
  }
  return bookingResult({ok:true});
}
