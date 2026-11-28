// Sólo se evalúan declaraciones estructuradas. La aceptación de un viajante
// jamás levanta una prohibición de plataforma ni acredita un permiso legal.
export const cargoClasses=['general','alimentos','repuestos','herramientas','insumos rurales','otro'];
export const cargoConditions=['refrigeración','protección de lluvia','posición vertical','sujeción especial'];
export function validConditions(list){
  return Array.isArray(list)&&list.every(item=>cargoConditions.includes(item))&&new Set(list).size===list.length;
}
export function checkDeclaration(cargo,policy){
  if(!cargo || cargo.safety!=='ordinaria')throw Error('La demo sólo admite carga legal y no peligrosa que el vecino pueda identificar como tal.');
  if(!cargoClasses.includes(cargo.category)||!validConditions(cargo.needs))throw Error('Indicá la categoría y las condiciones de transporte de la carga.');
  if(policy.prohibitedCargo?.includes(cargo.category))throw Error('Esta categoría de carga está restringida en la plataforma.');
  return {safety:cargo.safety,category:cargo.category,needs:cargo.needs};
}
export function compatibleCargo(order,trip,policy){
  if(!order.cargo){
    // Los avisos históricos públicos ya conservan la declaración general.
    // El contenido reservado necesita la declaración específica antes de contratar.
    if(order.partiallyDeclared||policy.prohibitedCargo?.length)throw Error('Actualizá la declaración de carga del pedido histórico.');
    return;
  }
  const cargo=checkDeclaration(order.cargo,policy);
  if(trip.vehicle.excludedCargo?.includes(cargo.category))throw Error('El vehículo excluye esta categoría de carga.');
  if(cargo.needs.some(need=>!trip.vehicle.equipment?.includes(need)))throw Error('El vehículo carece del acondicionamiento declarado para el pedido.');
}
