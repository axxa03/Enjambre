const communityPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
const communitySame=(a,b)=>a[0]===b[0]&&a[1]===b[1];
export function communityGeometry(value){
  const {type,coordinates}=value??{};
  if(type==='Point')return communityPoint(coordinates)?{type,coordinates}:null;
  if(!['LineString','Polygon'].includes(type)||!Array.isArray(coordinates)||type==='Polygon'&&coordinates.length!==1)return null;
  const points=type==='Polygon'?coordinates[0]:coordinates;
  if(!Array.isArray(points)||points.length<(type==='Polygon'?4:2)||points.length>250||!points.every(communityPoint))return null;
  if(points.every(point=>communitySame(point,points[0])))return null;
  if(type==='Polygon'&&!communitySame(points[0],points.at(-1)))return null;
  return {type,coordinates};
}
function communityPoints(geometry){
  return geometry.type==='Point'?[geometry.coordinates]:geometry.type==='Polygon'?geometry.coordinates[0]:geometry.coordinates;
}
export function communityBounds(geometry){
  const points=communityPoints(geometry);
  const lats=points.map(point=>point[1]),lons=points.map(point=>point[0]);
  return [Math.min(...lats),Math.min(...lons),Math.max(...lats),Math.max(...lons)];
}
function communityInside([x,y],ring){
  let inside=false;
  for(let i=1;i<ring.length;i++){
    const [ax,ay]=ring[i-1],[bx,by]=ring[i];
    if((ay>y)!==(by>y)&&x<(bx-ax)*(y-ay)/(by-ay)+ax)inside=!inside;
  }
  return inside;
}
function communityPointSegment(p,a,b){
  const dx=b[0]-a[0],dy=b[1]-a[1],length=dx*dx+dy*dy;
  const t=length?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length)):0;
  return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
}
function communityCross(a,b,p){
  return (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
}
function communitySegmentDistance(a,b,c,d){
  if(communityCross(a,b,c)*communityCross(a,b,d)<0&&communityCross(c,d,a)*communityCross(c,d,b)<0)return 0;
  return Math.min(communityPointSegment(a,c,d),communityPointSegment(b,c,d),communityPointSegment(c,a,b),communityPointSegment(d,a,b));
}
export function communityDistance(first,second){
  const a=communityPoints(first),b=communityPoints(second);
  if(first.type==='Polygon'&&communityInside(b[0],a)||second.type==='Polygon'&&communityInside(a[0],b))return 0;
  // Equirectangular local: aproxima distancias de corredor en km. No
  // determina transitabilidad ni reemplaza el trazado del proveedor vial.
  const reference=a[0],scale=Math.cos((reference[1]+b[0][1])*Math.PI/360);
  const project=([x,y])=>[(x-reference[0])*111.195*scale,(y-reference[1])*111.195];
  const one=a.map(project),two=b.map(project);
  if(one.length===1)one.push(one[0]);
  if(two.length===1)two.push(two[0]);
  let best=Infinity;
  for(let i=1;i<one.length&&best>0;i++){
    for(let j=1;j<two.length&&best>0;j++)best=Math.min(best,communitySegmentDistance(one[i-1],one[i],two[j-1],two[j]));
  }
  return best;
}
