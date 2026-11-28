import {cargoClasses} from './cargo.mjs';
// Referencias iniciales del 28 de noviembre. El gasoil es una muestra para la
// demo; el promedio nacional operativo se carga en administración desde Naftas.
export const demoPolicy={
  fuelPrices:{gasoil:2449,nafta:2506},fuelReferences:{
    gasoil:{fuel:'gasoil',price:2449,scope:'ejemplo',date:'2026-11-01',source:'IIEP (UBA-CONICET), promedio nacional de gasoil común de principios de noviembre',manual:true},
    nafta:{fuel:'nafta',price:2506,scope:'local',date:'2026-11-28',source:'Ruta0, Armstrong → Santa Fe (nafta súper, costo por litro inferido)',manual:true}
  },restrictionFees:{},fuelSource:'manual',baseMultiplier:1,zoneFactors:{inside:2,outside:4,delivery:3},
  perKg:0,perM3:0,occupationFee:0,minimum:0,surcharge:0,loadConsumptionFactor:0,
  urgency:{Normal:1},negotiationMinutes:20,corridorKm:2,jurisdictions:[],prohibitedCargo:[]
};
export function validatePolicy(p){
  const amount=v=>Number.isFinite(v)&&v>=0;
  const map=(v,test)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.entries(v).every(([k,value])=>k.trim()&&test(value));
  if(!p||p.fuelSource!=='manual'||!map(p.fuelPrices,v=>amount(v)&&v>0)||
    !['baseMultiplier','perKg','perM3','occupationFee','minimum','surcharge','loadConsumptionFactor'].every(k=>amount(p[k]))||
    !['inside','outside','delivery'].every(k=>amount(p.zoneFactors?.[k]))||
    !map(p.urgency,v=>amount(v)&&v>0)||!p.urgency.Normal||
    !Number.isFinite(p.negotiationMinutes)||p.negotiationMinutes<=0||!Number.isFinite(p.corridorKm)||p.corridorKm<=0||
    !Array.isArray(p.jurisdictions)||!p.jurisdictions.every(v=>typeof v==='string'&&v.trim()))throw Error('Configuración tarifaria o logística inválida.');
  if(p.prohibitedCargo!=null&&(!Array.isArray(p.prohibitedCargo)||!p.prohibitedCargo.every(c=>cargoClasses.includes(c))))throw Error('Revisá las categorías de carga restringidas.');
  const refs={};
  for(const [fuel,price] of Object.entries(p.fuelPrices)){
    // Las tarifas de versiones anteriores carecen de procedencia documentada.
    const ref=p.fuelReferences?.[fuel]??{scope:'ejemplo',source:'Demo Enjambre Rural',date:null,manual:true};
    if(!['promedio nacional','local','ejemplo'].includes(ref.scope)||typeof ref.source!=='string'||!ref.source.trim()||
      (ref.scope==='promedio nacional'&&!/^https:\/\/(www\.)?naftas\.com\.ar\/?$/.test(ref.source))||
      (ref.scope!=='ejemplo'||ref.date!=null)&&!/^\d{4}-\d{2}-\d{2}$/.test(ref.date)||ref.manual!==true)throw Error('Revisá fuente, fecha y alcance del combustible.');
    refs[fuel]={...ref,fuel,price};
  }
  for(const ref of Object.values(refs)){
    if(ref.date!=null){
      const time=Date.parse(ref.date+'T00:00:00Z');
      if(!Number.isFinite(time)||new Date(time).toISOString().slice(0,10)!==ref.date)throw Error('Fecha de combustible inválida.');
    }
  }
  if(!map(p.restrictionFees??{},amount))throw Error('Recargos por restricción inválidos.');
  return {...p,fuelReferences:refs,restrictionFees:p.restrictionFees??{},corridorKm:2,negotiationMinutes:20,prohibitedCargo:p.prohibitedCargo??[]};
}
export function configuredFuelReference(vehicle,policy){
  const fuel=Object.keys(policy.fuelPrices).find(key=>key.toLowerCase()===vehicle.fuel.trim().toLowerCase());
  if(!fuel)return null;
  const price=policy.fuelPrices[fuel];
  return {...(policy.fuelReferences?.[fuel]??{scope:'ejemplo',source:'Demo Enjambre Rural',date:null,manual:true}),fuel,price};
}
export function transportQuote(trip,order,route,policy){
  const fuelReference=configuredFuelReference(trip.vehicle,policy);
  if(!fuelReference)return {amount:null,condition:'Falta configurar el precio por litro de '+trip.vehicle.fuel+'.'};
  const occupation=Math.max(order.kg/trip.vehicle.maxKg,order.volume/trip.vehicle.volumeM3);
  const perKm=trip.vehicle.litersPer100Km/100*fuelReference.price;
  const base=route.originalMeters/1000*perKm*policy.baseMultiplier;
  // El consumo extra por ocupación aplica al viaje con la carga. La base
  // personal conserva el consumo declarado sin este ajuste.
  const loadedPerKm=perKm*(1+occupation*policy.loadConsumptionFactor);
  const {inside,outside,delivery}=policy.zoneFactors;
  const additional=(route.inside*inside+route.outside*outside+route.delivery*delivery)/1000*loadedPerKm;
  const restrictions=(trip.vehicle.restrictions??[]).reduce((sum,r)=>sum+(policy.restrictionFees?.[r]??0),0);
  const subtotal=base+additional+order.kg*policy.perKg+order.volume*policy.perM3+occupation*policy.occupationFee+restrictions+policy.surcharge;
  // El piso administrativo ajusta la cotización inicial. El mínimo del
  // viajante sigue siendo una referencia para sumar ingresos de varios pedidos.
  const beforeMinimum=subtotal*policy.urgency.Normal;
  const amount=Math.round(Math.max(beforeMinimum,policy.minimum??0)*100)/100;
  return {amount,base,additional,perKm,distances:route,fuelReference};
}

// El recorrido de ejemplo tiene retiros en la parada base. Usamos un consumo
// medio ponderado por superficie para cotizar con el mismo motor operativo.
export function quoteArmstrongScenario(sample,input,policy){
  const {scenario,soloKm,consumption,price,fuel}=input??{};
  const triple=(list,test)=>Array.isArray(list)&&list.length===3&&list.every(v=>Number.isFinite(v)&&test(v));
  if(!['door','neighbor'].includes(scenario)||!['nafta','gasoil'].includes(fuel)||
    !triple(soloKm,v=>v>=0)||!triple(consumption,v=>v>0)||!Number.isFinite(price)||price<=0)throw Error('Revisá las distancias, el consumo y el precio.');
  const km=soloKm.reduce((total,value)=>total+value,0);
  if(!km)throw Error('Ingresá una distancia mayor a cero.');
  const litersPer100Km=soloKm.reduce((sum,segment,i)=>sum+(segment/km)*consumption[i],0);
  const trip={vehicle:{fuel,litersPer100Km,maxKg:1000,volumeM3:5}};
  // Las dimensiones de ejemplo se usan solamente si la política tiene recargos por carga.
  const simulationPolicy={...policy,fuelPrices:{...policy.fuelPrices,[fuel]:price}};
  return sample.orders.map(order=>{
    const meters=km*1000;
    const delivery=scenario==='neighbor'&&order.id==='molino'?0:Math.max(0,order.individualMeters-meters);
    const quote=transportQuote(trip,{kg:order.kg??0,volume:order.volume??0},
      {originalMeters:meters,inside:0,outside:0,delivery},simulationPolicy);
    const round=value=>Math.round(value*100)/100;
    return {...order,base:round(quote.base),delivery:round(quote.additional),amount:quote.amount};
  });
}
