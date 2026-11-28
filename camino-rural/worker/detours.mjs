// Intersección de una arista vial con la unión de las cápsulas de 2 km
// alrededor de la ruta original. Todas las coordenadas aquí son GeoJSON.
// La proyección tangente local se centra en la arista (distancias en metros).
function corridorFraction(a,b,line){
  const sy=111195,sx=sy*Math.cos((a[1]+b[1])*Math.PI/360);
  const dx=(b[0]-a[0])*sx,dy=(b[1]-a[1])*sy;
  const intervals=[],radius=2000+1e-8,dd=dx*dx+dy*dy;
  if(!dd)return 1;
  function add(lo,hi){lo=Math.max(0,lo);hi=Math.min(1,hi);if(lo<hi)intervals.push([lo,hi]);}
  function circle(x,y){
    const center=(dx*x+dy*y)/dd;
    const delta=(radius*radius-(dx*y-dy*x)**2/dd)/dd;
    if(delta>=0)add(center-Math.sqrt(delta),center+Math.sqrt(delta));
  }
  function band(offset,slope,min,max){
    if(!slope)return offset>=min&&offset<=max?[-Infinity,Infinity]:[1,0];
    const p=(min-offset)/slope,q=(max-offset)/slope;
    return [Math.min(p,q),Math.max(p,q)];
  }
  for(let i=1;i<line.length;i++){
    const x=(line[i-1][0]-a[0])*sx,y=(line[i-1][1]-a[1])*sy;
    const u=(line[i][0]-line[i-1][0])*sx,v=(line[i][1]-line[i-1][1])*sy;
    const len=Math.hypot(u,v);
    // Caminos argentinos largos contienen miles de aristas. Evitamos crear
    // intervalos si las cajas proyectadas están a más de un radio entre sí.
    if(Math.min(x,x+u)>Math.max(0,dx)+radius||Math.max(x,x+u)<Math.min(0,dx)-radius||
       Math.min(y,y+v)>Math.max(0,dy)+radius||Math.max(y,y+v)<Math.min(0,dy)-radius)continue;
    circle(x,y);circle(x+u,y+v);
    if(!len)continue;
    const along=band(-(x*u+y*v)/len,(dx*u+dy*v)/len,0,len);
    const across=band((x*v-y*u)/len,(dy*u-dx*v)/len,-radius-1e-8,radius+1e-8);
    add(Math.max(along[0],across[0]),Math.min(along[1],across[1]));
  }
  intervals.sort((p,q)=>p[0]-q[0]);
  let covered=0,end=0;
  for(const [lo,hi] of intervals){covered+=Math.max(0,hi-Math.max(lo,end));end=Math.max(end,hi);}
  return Math.min(1,covered);
}

import {roadRoute} from './routes.mjs';
export async function verifiedRoad(stops,env){
  const points=stops.map(s=>s.point[1]+','+s.point[0]).join(';');
  const response=await roadRoute(new Request('https://internal/api/route?points='+encodeURIComponent(points)),env);
  if(response.ok){
    const {route}=await response.json();
    if(route.geometry.coordinates?.length>=2)return route;
  }
  throw Error('No se pudo verificar el recorrido por caminos para cotizar.');
}
export function outsideMeters(route,line){
  const coords=route.geometry.coordinates;
  let total=0,outside=0;
  for(let i=1;i<coords.length;i++){
    const a=coords[i-1],b=coords[i];
    const length=Math.hypot((a[0]-b[0])*Math.cos((a[1]+b[1])*Math.PI/360),a[1]-b[1]);
    total+=length;outside+=length*(1-corridorFraction(a,b,line));
  }
  // La geometría reparte la distancia vial que informa el proveedor.
  return total?route.distance*outside/total:0;
}
export async function individualDistance(trip,plan,env){
  const personal=plan.stops.filter(s=>!s.orderId);
  const original=trip.baseGeometry?.length>=2&&Number.isFinite(trip.baseDistanceM)
    ?{geometry:{coordinates:trip.baseGeometry},distance:trip.baseDistanceM}:await verifiedRoad(personal,env);
  const pickupStops=plan.stops.filter(s=>s.label!=='Entrega');
  const pickup=await verifiedRoad(pickupStops,env);
  const full=await verifiedRoad(plan.stops,env);
  // El retiro se evalúa conservando el orden de las paradas personales.
  // Quitar solo la entrega aísla su entrada y su salida, aun fuera de zona.
  const extra=Math.max(0,full.distance-original.distance);
  const pickupExtra=Math.min(extra,Math.max(0,pickup.distance-original.distance));
  const outside=Math.min(pickupExtra,outsideMeters(pickup,original.geometry.coordinates));
  return {originalMeters:original.distance,inside:pickupExtra-outside,outside,delivery:extra-pickupExtra};
}
