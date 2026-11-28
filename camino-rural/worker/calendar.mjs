// Calendario en hora civil argentina (UTC-3), igual que los avisos existentes.
// Una excepción por fecha reemplaza las franjas semanales de ese día, incluso
// con una lista vacía para feriados. Los intervalos que cruzan medianoche se
// representan como dos franjas de días consecutivos.
const calendarDayMs=86400000, argentinaOffset=10800000;
export function argentinaInstant(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value))return NaN;
  const instant=Date.parse(value+':00-03:00');
  // El parseo de Date normaliza días inexistentes. El formulario y el backend
  // deben conservar exactamente la fecha civil que eligió el usuario.
  return Number.isFinite(instant)&&new Date(instant-argentinaOffset).toISOString().slice(0,16)===value?instant:NaN;
}

const clockMinute=s=>s==='24:00'?1440:/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)?Number(s.slice(0,2))*60+Number(s.slice(3)):NaN;
const validSlot=slot=>Array.isArray(slot)&&slot.length===2&&slot.every(s=>typeof s==='string')&&clockMinute(slot[0])<clockMinute(slot[1]);
export function validateHours(hours){
  if(!hours||!Array.isArray(hours.week)||hours.week.length!==7||!hours.week.every(slots=>Array.isArray(slots)&&slots.every(validSlot)))throw Error('Revisá las franjas semanales del comercio.');
  if(!hours.special||typeof hours.special!=='object'||Array.isArray(hours.special)||
    !Object.entries(hours.special).every(([date,slots])=>/^\d{4}-\d\d-\d\d$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().startsWith(date)&&Array.isArray(slots)&&slots.every(validSlot)))throw Error('Revisá los horarios especiales del comercio.');
  return hours;
}
export function serviceStart(arrival,deadline,minutes,hours){
  if(!hours)return arrival+minutes*60000<=deadline?arrival:null;
  const day=Math.floor((arrival-argentinaOffset)/calendarDayMs)*calendarDayMs+argentinaOffset;
  // Una semana sin excepción cubre todas las posibilidades recurrentes.
  // También se evalúan aperturas excepcionales futuras si la semana está cerrada.
  const specials=Object.keys(hours.special);
  const candidates=new Set(specials.map(d=>Date.parse(d)+argentinaOffset));
  for(let i=0;i<7*(specials.length+1)&&day+i*calendarDayMs<=deadline;i++)candidates.add(day+i*calendarDayMs);
  for(const midnight of [...candidates].sort((a,b)=>a-b)){
    if(midnight+calendarDayMs<=arrival||midnight>deadline)continue;
    const local=new Date(midnight-argentinaOffset);
    const slots=hours.special[local.toISOString().slice(0,10)]??hours.week[local.getUTCDay()];
    let best=Infinity;
    for(const [a,b] of slots){
      const start=Math.max(arrival,midnight+clockMinute(a)*60000);
      if(start+minutes*60000<=Math.min(deadline,midnight+clockMinute(b)*60000))best=Math.min(best,start);
    }
    if(best!==Infinity)return best;
  }
  return null;
}
export function orderStops(n){
  if(n.pickups===undefined)return [{point:n.coordinates.origin,merchant:false,serviceMinutes:0}];
  if(!Array.isArray(n.pickups)||!n.pickups.length)throw Error('Indicá al menos un retiro.');
  return n.pickups.map((item,i)=>{
    const point=i===0?n.coordinates.origin:item.point;
    if(!item||!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)||Math.abs(point[0])>90||Math.abs(point[1])>180)throw Error('Marcá cada retiro en el mapa.');
    if(typeof item.name!=='string'||!item.name.trim()||item.name.length>200||typeof item.merchant!=='boolean')throw Error('Revisá el nombre y el tipo de cada punto de retiro.');
    if(!Number.isFinite(item.serviceMinutes)||item.serviceMinutes<0||!Number.isSafeInteger(item.serviceMinutes))throw Error('Indicá los minutos previstos para el retiro.');
    const hours=item.hours==null?null:validateHours(item.hours);
    return {point,name:item.name.trim(),merchant:item.merchant,hours,serviceMinutes:item.serviceMinutes,hoursConfirmed:!!hours&&item.hoursConfirmed===true};
  });
}
