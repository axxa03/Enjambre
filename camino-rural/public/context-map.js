const maps=new WeakMap();

export function showContextMap(disclosure,operations,notifications,L,openOperation,openAlert){
  let view=maps.get(disclosure);
  if(!view){
    const canvas=document.createElement('div');
    canvas.className='activity-map';
    canvas.setAttribute('aria-label','Mapa de tus operaciones');
    disclosure.querySelector('#trip-map-content').append(canvas);
    view={canvas};
    maps.set(disclosure,view);
  }
  function render(){
    if(!disclosure.open)return;
    if(!view.map){
      view.map=L.map(view.canvas);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(view.map);
      view.layers=Object.fromEntries(['Viajes','Pedidos','Retiros y entregas','Alertas de caminos'].map(label=>[label,L.layerGroup().addTo(view.map)]));
      L.control.layers({},view.layers,{collapsed:false}).addTo(view.map);
    }
    const {map,layers}=view;
    Object.values(layers).forEach(layer=>layer.clearLayers());
    const bounds=L.latLngBounds([]);
    const popup=(title,buttonText,action)=>{
      const content=document.createElement('div'),button=document.createElement('button');
      button.type='button';button.textContent=buttonText;button.onclick=action;
      content.append(title,document.createElement('br'),button);
      return content;
    };
    for(const own of operations){
      const title=own.origin+' → '+own.destination;
      const open=()=>openOperation(own.id);
      if(own.kind==='oferta'&&own.geometry?.length>1){
        const line=L.polyline(own.geometry.map(([lon,lat])=>[lat,lon]),{color:'#214f38',weight:5});
        line.bindPopup(popup(title,'Ver viaje',open)).addTo(layers.Viajes);
        bounds.extend(line.getBounds());
      }
      // Los puntos exactos provienen sólo de los avisos del perfil. Las
      // coincidencias preliminares se consultan en la ficha de la operación.
      if(own.kind==='pedido'&&own.points?.length===2&&own.points.every(Boolean)){
        const [pickup,delivery]=own.points;
        L.circleMarker(delivery,{color:'#314b86',radius:10,fillOpacity:.3}).bindPopup(popup(title,'Ver pedido',open)).addTo(layers.Pedidos);
        [[pickup,'Retiro'],[delivery,'Entrega']].forEach(([point,label])=>{
          L.marker(point,{alt:label}).bindPopup(popup(label+' · '+title,'Ver pedido',open)).addTo(layers['Retiros y entregas']);
          bounds.extend(point);
        });
      }
    }
    const ownIds=new Set(operations.map(own=>own.id));
    for(const item of notifications.filter(item=>item.operations.some(id=>ownIds.has(id)))){
      const label=item.alert.subtype+' · '+item.alert.severity+' · '+item.alert.status;
      L.geoJSON(item.alert.geometry,{style:{color:'#9c3026',weight:6},
        pointToLayer:(_,point)=>L.circleMarker(point,{radius:8,color:'#9c3026'})})
        .bindPopup(popup(label,'Ver alerta',()=>openAlert(item.alert.id))).addTo(layers['Alertas de caminos']);
    }
    map.invalidateSize();
    if(!view.centered&&bounds.isValid()){map.fitBounds(bounds,{padding:[20,20],maxZoom:16});view.centered=true;}
  }
  disclosure.ontoggle=render;
  render();
}
