// Los controles reflejan el estado recibido. El servidor vuelve a comprobar
// titular, versión y transición aunque un cliente envíe otra acción.
(()=>{
  const node=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
  const time=t=>new Date(t).toLocaleString('es-AR',{timeZone:'America/Argentina/Buenos_Aires'});
  async function api(payload){
    const headers={'X-Notebook':localStorage.getItem('camino.notebook')};
    const options={headers,cache:'no-store'};
    if(payload){options.method='POST';headers['Content-Type']='application/json';options.body=JSON.stringify({actionId:crypto.randomUUID(),...payload});}
    const response=await fetch('/api/bookings',options),data=await response.json();
    if(!response.ok)throw Error(data.error);
    return data;
  }
  function button(parent,label,action){
    const button=node('button',label),feedback=node('output');
    feedback.className='notice';feedback.dataset.state='error';parent.append(button,feedback);
    button.onclick=async()=>{
      button.disabled=true;feedback.textContent='';
      try{await action();}catch(error){feedback.textContent=error.message;}finally{button.disabled=false;}
    };
    return button;
  }
  function field(parent,label,type){
    const wrapper=node('label',label+' '),input=node('input');input.type=type;wrapper.append(input);parent.append(wrapper);return input;
  }
  function renderQuote(controls,ids,estimate){
    controls.replaceChildren(node('p',(estimate.quote.amount==null?estimate.quote.condition:'Transporte estimado: $'+estimate.quote.amount)+
      ' · Desvío '+estimate.extraKm.toFixed(2)+' km · Recorrido completo '+Math.ceil(estimate.durationMinutes)+' min'+
      (estimate.deliveryAt!=null?' · Entrega estimada '+time(estimate.deliveryAt):'')));
    if(estimate.expires)controls.append(node('p','Responde el vecino antes de '+time(estimate.expires)));
    for(const condition of estimate.conditions)controls.append(node('small',condition+' '));
    const wait=field(controls,'Plazo de respuesta (minutos)','number');wait.min='20';wait.value='20';
    const amount=field(controls,'Mi propuesta de transporte ($, opcional)','number');amount.min='0';amount.step='0.01';
    const ref=estimate.quote.fuelReference;
    if(ref)controls.append(node('p','Base $'+estimate.quote.base.toFixed(2)+' · Adicional por caminos $'+estimate.quote.additional.toFixed(2)+' · '+ref.fuel+' $'+ref.price+'/l · '+ref.scope+' · '+ref.source+' · '+(ref.date??'fecha sin registrar')));
    button(controls,'Rechazar oferta',async()=>{await api({action:'descartar',...ids,waitMinutes:20});await reloadNotices();});
    button(controls,'Aceptar oferta',async()=>{await api({action:'seleccionar',...ids,expectedAmount:estimate.quote.amount,waitMinutes:Number(wait.value)});await reloadNotices();});
    button(controls,'Enviar contraoferta',async()=>{
      if(!amount.value)throw Error('Ingresá tu precio de transporte.');
      if(!wait.value||Number(wait.value)<=0)throw Error('Indicá cuánto querés esperar.');
      await api({action:'seleccionar',...ids,waitMinutes:Number(wait.value),proposal:amount.value===''?null:Number(amount.value)});
      controls.replaceChildren(node('p','Solicitud enviada.'));await reloadNotices();
    });
  }
  function offer(parent,own,match){
    if(own.kind!=='pedido')return;
    const controls=node('div');parent.append(controls);
    const ids={trip:match.id,shipment:own.id};
    const consult=async()=>{
      const estimate=await api({action:'consultar',...ids});
      renderQuote(controls,ids,estimate);return estimate;
    };
    button(controls,'Consultar oferta de transporte',consult);
    return {parent,match,consult};
  }
  function compareOffers(parent,group,candidates,{automatic=false}={}){
    if(candidates.length<2)return false;
    const compare=button(parent,'Comparar ofertas',async()=>{
      const verified=[],unavailable=[];
      // Consultas secuenciales: no saturar el proveedor vial con una ráfaga
      // de matrices. Una caída parcial conserva las otras ofertas verificadas.
      for(const candidate of candidates){
        if(automatic&&!parent.isConnected)return;
        try{verified.push({...candidate,estimate:await candidate.consult()});}
        catch(error){candidate.parent.lastElementChild.replaceChildren(node('p',error.message));unavailable.push(candidate);}
      }
      // Cada punto cuenta otra oferta a la que ésta iguala o supera en todos
      // los criterios y mejora en al menos uno. No se suman pesos con km o $.
      // Una tarifa desconocida queda como condición para negociar.
      function criteria({match,estimate:e}){
        return [-(match.jurisdictionMatches??0),e.quote.amount??Infinity,e.extraKm,e.deliveryAt??Infinity,
          e.durationMinutes,e.meetsMinimum===true?0:1];
      }
      for(const option of verified){
        const values=criteria(option);
        option.score=verified.filter(other=>{
          const alternative=criteria(other);
          return values.every((v,i)=>v<=alternative[i])&&values.some((v,i)=>v<alternative[i]);
        }).length;
      }
      verified.sort((a,b)=>b.score-a.score||b.match.jurisdictionMatches-a.match.jurisdictionMatches||
        (a.estimate.quote.amount??Infinity)-(b.estimate.quote.amount??Infinity)||a.estimate.extraKm-b.estimate.extraKm||
        a.estimate.deliveryAt-b.estimate.deliveryAt);
      for(const entry of verified){
        const summary=node('small','Supera en conjunto a '+entry.score+' de las otras '+(verified.length-1)+' ofertas verificadas.');
        entry.parent.lastElementChild.prepend(summary);
      }
      for(const entry of [...verified,...unavailable])group.append(entry.parent);
    });
    // loadBoard adjunta la tarjeta antes de iniciar la comparación, que
    // reutiliza esas cotizaciones y evita disparar una segunda ronda.
    if(automatic)queueMicrotask(compare.onclick);
    return automatic;
  }
  async function photoData(input){
    const file=input?.files[0];if(!file)return null;
    if(file.size>650000)throw Error('Elegí una foto JPEG o PNG de hasta 650 KB.');
    return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('No se pudo leer la foto.'));reader.readAsDataURL(file);});
  }
  function manageControl(parent,notice,reload,{combine=false}={}){
    const panel=node('details');panel.append(node('summary','Gestionar aviso · '+notice.phase));parent.append(panel);
    async function manage(action,extra={}){
      const res=await fetch('/api/manage',{method:'POST',headers:{'X-Notebook':localStorage.getItem('camino.notebook'),'Content-Type':'application/json'},
        body:JSON.stringify({id:notice.id,action,...extra})});
      const data=await res.json();if(!res.ok)throw Error(data.error);await reload();
    }
    if(!['finalizado','cancelado'].includes(notice.phase)){
      if(notice.kind==='oferta'){
        if(['publicado','preparado'].includes(notice.phase)){
          const suggestion=node('div');
          let inFlight;
          async function renderCombination(){
            const container=combine?parent:panel;
            const res=await fetch('/api/combinations?trip='+encodeURIComponent(notice.id),{headers:{'X-Notebook':localStorage.getItem('camino.notebook')}});
            const data=await res.json();if(!res.ok)throw Error(data.error);
            if(!container.isConnected)return;
            suggestion.replaceChildren(node('p','Acordado $'+data.confirmed+' · Mínimo $'+data.minimum));
            if(data.items.length){
              suggestion.append(node('p','Si se aceptan juntos: $'+data.projected+' en total · '+(data.reaches?'Alcanza el mínimo':'Por debajo del mínimo')));
              const list=node('ul');for(const item of data.items)list.append(node('li',item.label+' · $'+item.amount+' · '+item.state));suggestion.append(list);
            }else suggestion.append(node('p','Sin combinación de solicitudes pendientes con capacidad y recorrido verificados.'));
            if(data.economics){
              const {renderTripEconomics}=await import('/trip-economics.js');
              renderTripEconomics(suggestion,data.economics);
            }else suggestion.append(node('p','La comparación necesita una ruta verificada. Podés reintentar o usar el simulador con tus distancias.'));
          }
          function compare(){
            // El control y la búsqueda automática comparten la consulta en curso.
            return inFlight??=(renderCombination().finally(()=>{inFlight=null;}));
          }
          button(panel,'Combinar solicitudes y comparar costos',compare);
          if(combine){
            parent.append(suggestion);
            suggestion.append(node('p','Comparando solicitudes para este viaje…'));
            void compare().catch(error=>suggestion.replaceChildren(node('p',error.message)));
          }else panel.append(suggestion);
        }
        const minimum=field(panel,'Remuneración mínima ($)','number');minimum.min='0';
        button(panel,'Guardar mínimo',()=>{if(!minimum.value)throw Error('Indicá un mínimo.');return manage('minimum',{minimumFee:Number(minimum.value)});});
        const transition={publicado:['Preparar viaje','preparar'],preparado:['Iniciar viaje','iniciar'],'en curso':['Finalizar viaje','finalizar']}[notice.phase];
        if(transition)button(panel,transition[0],()=>manage(transition[1]));
      }
      if(notice.legacyCargo && notice.phase==='publicado'){
        const label=node('label','Categoría de la carga '),category=node('select');label.append(category);panel.append(label);
        for(const c of notice.legacyCargo.categories){const opt=node('option',c);opt.value=c;category.append(opt);}
        const needs=notice.legacyCargo.conditions.map(c=>[c,field(panel,'Requiere '+c,'checkbox')]);
        const safe=field(panel,'Confirmo que la carga es legal y no peligrosa','checkbox');
        button(panel,'Completar declaración de carga',()=>manage('declarar carga',{cargo:{category:category.value,
          safety:safe.checked?'ordinaria':'incierta',needs:needs.filter(([,input])=>input.checked).map(([c])=>c)}}));
      }
      if(notice.phase==='publicado'){
        const detail=field(panel,'Descripción','text'),start=field(panel,'Inicio (Argentina)','datetime-local'),end=field(panel,'Fin (Argentina)','datetime-local');
        detail.value=notice.detail;start.value=new Date(notice.starts-10800000).toISOString().slice(0,16);end.value=new Date(notice.ends-10800000).toISOString().slice(0,16);
        const returnStart=notice.roundTrip?field(panel,'Salida de regreso (Argentina)','datetime-local'):null;
        if(returnStart&&notice.returnStarts!=null)returnStart.value=new Date(notice.returnStarts-10800000).toISOString().slice(0,16);
        button(panel,'Guardar cambios',()=>manage('editar',{detail:detail.value,start:start.value,end:end.value,returnStart:returnStart?.value}));
      }
      if(notice.phase!=='en curso')button(panel,'Cancelar aviso',()=>manage('cancelar'));
    }
  }
  // Banda de proximidad en metros. Leaflet dibuja en píxeles: la escala
  // visible depende del zoom y la latitud, incluso con el mismo recorrido.
  function baseCorridor(map,geometry,radius){
    const line={type:'LineString',coordinates:geometry};
    const band=L.geoJSON(line,{interactive:false,style:{color:'var(--brand-green)',opacity:.17,lineCap:'round',lineJoin:'round'}}).addTo(map);
    const resize=()=>{
      const center=map.getCenter(),pixel=map.latLngToContainerPoint(center);
      const meters=map.distance(center,map.containerPointToLatLng(pixel.add([1,0])));
      if(meters>0)band.setStyle({weight:radius*2000/meters});
    };
    map.whenReady(resize);map.on('zoomend moveend',resize);
    return L.geoJSON(line,{style:{color:'var(--chart-5)',dashArray:'8 8'}}).addTo(map);
  }
  function planControl(parent,id){
    button(parent,'Ver ruta y horarios actuales',async()=>{
      const res=await fetch('/api/trip-plan?trip='+encodeURIComponent(id),{headers:{'X-Notebook':localStorage.getItem('camino.notebook')}});
      const plan=await res.json();if(!res.ok)throw Error(plan.error);
      const panel=node('div');parent.querySelector('[data-route]')?.remove();panel.dataset.route='true';parent.append(panel);
      if(plan.minimum!=null){
        panel.append(node('p','Transporte acordado $'+plan.income+' · Mínimo deseado $'+plan.minimum+' · '+(plan.income>=plan.minimum?'Alcanzado':'Por debajo del mínimo')));
        for(const [used,total,unit] of [[plan.usedKg,plan.totalKg,'kg'],[plan.usedVolume,plan.totalVolume,'m³']]){
          const label=node('label','Reservado '+used.toFixed(2)+' de '+total.toFixed(2)+' '+unit+' '),bar=node('progress');bar.max=total;bar.value=used;label.append(bar);panel.append(label);
        }
        panel.append(node('p','Base '+(plan.originalMeters/1000).toFixed(2)+' km · Con pedidos '+(plan.modifiedMeters/1000).toFixed(2)+' km · '+Math.ceil(plan.durationMinutes)+' min'));
        if(window.L&&plan.geometry){
          const canvas=node('div');canvas.className='inline-map';canvas.style.height='260px';panel.append(canvas);const map=L.map(canvas);
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'© OpenStreetMap contributors'}).addTo(map);
          if(plan.baseGeometry){baseCorridor(map,plan.baseGeometry,plan.corridorRadiusKm);panel.append(node('p','Franja verde: '+plan.corridorRadiusKm+' km alrededor de la ruta base.'));}
          const layer=L.geoJSON(plan.geometry,{style:{color:'var(--chart-1)'}}).addTo(map);map.fitBounds(layer.getBounds());
          for(const stop of plan.stops)L.marker(stop.point).addTo(map).bindTooltip(node('span',stop.label));
        }
      }
      const list=node('ol');for(const stop of plan.stops){
        const row=node('li',stop.label+' · '+time(stop.arrival));
        for(const item of stop.items??[])row.append(node('div',item.detail+' · '+time(item.arrival)));
        list.append(row);
      }
      panel.append(list);
    });
  }
  function dealView(deal,alternativeTrips){
    const section=node('section'),driver=deal.role==='viajante',pending=['negociación','pendiente de confirmación'].includes(deal.state);
    const title=node('h3',deal.shipmentLabel),status=node('span',deal.state);
    title.className='record-title';status.className='badge';status.dataset.status=deal.state;
    title.append(status);
    section.append(title,node('p','Tu rol: '+deal.role+' · Transporte $'+deal.amount+(deal.sector?' · Sector '+deal.sector:'')));
    section.append(node('p',deal.quantity+' unidad(es) · '+deal.kg+' kg · '+deal.dimensions.join(' × ')+' m'));
    if(deal.cargo)section.append(node('p','Categoría: '+deal.cargo.category+' · '+(deal.cargo.needs.join(', ')||'Sin acondicionamiento especial')));
    if(deal.partiallyDeclared)section.append(node('p','Contenido parcialmente declarado: verificá qué podés transportar antes de aceptar.'));
    if(deal.restrictions?.length)section.append(node('p','Restricciones: '+deal.restrictions.join(', ')));
    if(deal.unknownHours)section.append(node('p','Horarios de comercio pendientes de verificar: '+deal.unknownHours));
    if(pending)section.append(node('p','Responde el '+(deal.state==='pendiente de confirmación'||deal.proposer==='vecino'?'viajante':'vecino')+' antes de '+time(deal.expires)));
    if(deal.starts)section.append(node('p','Salida '+time(deal.starts)+' · Cancelación ordinaria hasta '+time(deal.starts-3600000)+' · '+Math.max(0,Math.floor((deal.starts-3600000-Date.now())/60000))+' min restantes.'));
    if(deal.code)section.append(node('p','Código para recibir el pedido: '+deal.code));
    const controls=node('div');controls.className='bar';section.append(controls);
    const act=(label,action,values=()=>({}))=>button(controls,label,async()=>{
      await api({action,id:deal.id,version:deal.version,...await values()});await reloadNotices();
    });
    if(pending){
      if(deal.proposer!==deal.role&&(deal.state==='negociación'||deal.proposer==='sistema'&&driver)){
        const longer=driver&&deal.requestedMinutes?field(controls,'Acepto turnos de '+deal.requestedMinutes+' minutos','checkbox'):null;
        const amount=field(controls,'Propuesta ($)','number');amount.step='0.01';
        act('Proponer precio','proponer',()=>{if(!amount.value)throw Error('Ingresá el monto.');return {amount:Number(amount.value),acceptLonger:longer?.checked===true};});
        if(deal.state==='negociación')act('Aceptar precio','acordar',()=>({acceptLonger:longer?.checked===true}));
      }
      if(driver&&deal.state==='pendiente de confirmación'){
        const accepted=field(controls,'Verifiqué el bulto, el encaje y las restricciones','checkbox');
        const partial=deal.partiallyDeclared?field(controls,'Acepto transportar este contenido parcialmente declarado','checkbox'):null;
        act('Confirmar traslado','confirmar',()=>({acceptRestrictions:accepted.checked,acceptPartial:partial?.checked===true}));
      }
      act('Rechazar','rechazar');
    }
    if(['confirmado','retiro pendiente'].includes(deal.state))act('Cancelar pedido','cancelar');
    const progress={'confirmado':['Preparar retiro','preparar'],'retiro pendiente':['Registrar retiro','retirar'],'retirado':['Iniciar traslado','iniciar'],'en tránsito':['Confirmar entrega','entregar'],'entregado':['Finalizar y liquidar (demo)','finalizar']};
    if(driver&&progress[deal.state]){
      const [label,action]=progress[deal.state];
      const code=action==='entregar'?field(controls,'Código de entrega','text'):null;
      const file=['retirar','entregar'].includes(action)?field(controls,'Foto opcional','file'):null;
      if(file)file.accept='image/jpeg,image/png';
      act(label,action,async()=>({code:code?.value,photo:await photoData(file)}));
    }
    if(['confirmado','retiro pendiente','retirado','en tránsito'].includes(deal.state)){
      const cause=node('select');cause.setAttribute('aria-label','Causa del inconveniente');
      for(const value of ['Problema mecánico','Camino cortado','Emergencia','Clima','Otro'])cause.append(node('option',value));
      controls.append(cause);act('Reportar inconveniente','incidencia',()=>({cause:cause.value}));
    }
    if(deal.state==='incidencia'){
      if(deal.proposedStart)section.append(node('p','Salida alternativa propuesta: '+time(deal.proposedStart)));
      if(driver){
        act('Reanudar después de la incidencia','reanudar');
        const possible=alternativeTrips.filter(t=>t.id!==deal.trip);
        if(possible.length){
          const options=node('select');options.setAttribute('aria-label','Viaje alternativo');
          for(const trip of possible){const opt=node('option',trip.detail+' · '+time(trip.starts));opt.value=trip.id;options.append(opt);}
          controls.append(options);act('Proponer otro viaje','reprogramar',()=>({trip:options.value}));
        }
      }else if(deal.proposedTrip){
        const wait=field(controls,'Plazo de respuesta (minutos)','number');
        wait.min='20';wait.value='20';
        act('Aceptar cambio de viaje','aceptar reprogramación',()=>({waitMinutes:Number(wait.value)}));
      }
      act('Liberar pedido','liberar');
    }
    if(['confirmado','retiro pendiente','retirado','en tránsito','incidencia'].includes(deal.state))planControl(section,deal.trip);
    return section;
  }
  let reloadNotices=()=>refresh();
  async function refresh(reload){
    if(reload)reloadNotices=reload;
    const board=document.getElementById('operations');if(!board)return;
    const {deals,history,notifications,alternativeTrips}=await api();board.replaceChildren();
    if(deals.length)board.append(node('h2','Solicitudes y seguimiento'),...deals.map(d=>dealView(d,alternativeTrips)));
    if(history.length||notifications.length){
      const details=node('details');details.append(node('summary','Notificaciones e historial'));
      const timeline=[...history,...notifications].sort((a,b)=>b.at-a.at);
      for(const entry of timeline){
        if(entry.kind){
          const message=entry.kind==='match'?'Nueva coincidencia preliminar':'Cambió el recorrido del viaje';
          details.append(node('p',time(entry.at)+' · '+message+(entry.label?' · '+entry.label:'')));continue;
        }
        const line=node('p',time(entry.at)+' · '+entry.event+' · $'+entry.amount+(entry.expires?' · Vencimiento del turno '+time(entry.expires):''));
        if(entry.photo)button(line,'Ver foto',async()=>{
          const response=await fetch('/api/bookings?photo='+encodeURIComponent(entry.photo),{headers:{'X-Notebook':localStorage.getItem('camino.notebook')}});
          if(!response.ok)throw Error('No se pudo cargar el comprobante.');
          const img=node('img');img.alt='Comprobante del traslado';img.style.maxWidth='100%';img.src=(await response.json()).content;line.append(img);
        });
        details.append(line);
      }
      board.append(details);
    }
  }
  window.logisticsOperations={offer,compareOffers,refresh,planControl,manageControl,baseCorridor};
})();
