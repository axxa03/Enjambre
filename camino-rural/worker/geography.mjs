// Aproximación local sobre segmentos cortos de una geometría vial (GeoJSON
// usa lon/lat; los puntos marcados usan lat/lon). Solo clasifica proximidad,
// nunca estima kilómetros de conducción ni reparte costos.
export function orderedCorridor(line,pickup,delivery,radiusKm){
  let bestPickup=Infinity,bestPair=Infinity;
  if(!Array.isArray(line)||!pickup||!delivery)return null;
  function project(point,a,b){
    const east=111.195*Math.cos(point[0]*Math.PI/180);
    const x=(a[0]-point[1])*east,y=(a[1]-point[0])*111.195;
    const dx=(b[0]-a[0])*east,dy=(b[1]-a[1])*111.195;
    const t=Math.max(0,Math.min(1,-(x*dx+y*dy)/(dx*dx+dy*dy||1)));
    return {t,distance:Math.hypot(x+t*dx,y+t*dy)};
  }
  for(let i=1;i<line.length;i++){
    const p=project(pickup,line[i-1],line[i]),d=project(delivery,line[i-1],line[i]);
    // En una ida y vuelta la misma coordenada puede ocurrir dos veces. Se
    // requiere encontrar al menos un retiro anterior a la entrega.
    if(p.t<=d.t)bestPair=Math.min(bestPair,Math.max(p.distance,d.distance));
    bestPair=Math.min(bestPair,Math.max(bestPickup,d.distance));
    bestPickup=Math.min(bestPickup,p.distance);
  }
  return bestPair<=radiusKm?bestPair:null;
}
