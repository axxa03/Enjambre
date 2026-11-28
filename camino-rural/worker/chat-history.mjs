// The visible conversation ID helps the team find a trace. Only its browser can read it via HTTP.
// Hash the browser credential so the debug table never exposes a reusable notebook key.
async function chatIdentity(request){
  const notebook=request.headers.get('X-Notebook')||'';
  const conversation=request.headers.get('X-Conversation')||'';
  const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if(!uuid.test(notebook)||!uuid.test(conversation))return null;
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(notebook));
  return {conversation,owner:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
}
// Las acciones del modelo son solicitudes de lectura o revisión. La credencial
// viene de la petición real y ninguna acción de chat autoriza publicar ni reservar.
async function chatAction(request,env,action){
  if(action?.action==='road_report')return {text:'Abro el reporte de caminos para que puedas revisarlo.',action:'road_report'};
  if(action?.action==='road_context')return {text:'Acá están las alertas para tus zonas y traslados.',action:'road_context'};
  if(action?.action==='review')return {text:'Abro la ficha para que revises el aviso acá en el chat.',action:'review'};
  if(['notices','matches','combinations'].includes(action?.action)){
    const response=await notices(new Request(request.url,{headers:request.headers}),env);
    const data=await response.json();
    if(!response.ok)return {text:'No pude consultar tus avisos. '+data.error};
    const kind=action.action==='combinations'?'oferta':(['pedido','oferta'].includes(action.kind)?action.kind:undefined);
    const own=data.mine.filter(notice=>!kind||notice.kind===kind);
    if(!own.length)return {text:'Todavía no hay avisos propios de ese tipo. Contame qué necesitás transportar o qué viaje vas a hacer y busco para ese recorrido.'};
    // Las fichas usan el estado actual del servidor y la misma vista que las
    // coincidencias. El modelo decide qué consulta hacer, no inventa estados.
    if(action.action==='notices'){
      const text=own.length===1?'Encontré un aviso de tu perfil. Acá podés ver su estado y las acciones disponibles.':
        'Encontré '+own.length+' avisos de tu perfil. Acá podés ver su estado y las acciones disponibles.';
      return {text,action:'show_matches',kind};
    }
    const ids=new Set(own.map(notice=>notice.id));
    const text=action.action==='combinations'?'Estoy comprobando qué solicitudes y pedidos disponibles pueden viajar juntos en tus recorridos publicados.':
      chatMatchSummary(data.matches.filter(match=>ids.has(match.mine)),'para tus avisos publicados');
    return {text,action:'show_matches',kind};
  }
  if(action?.action!=='search')return null;
  const response=await searchConversationRoute(env,request.headers.get('X-Notebook'),action);
  return {text:response};
}

export async function recordedChat(request,env,path){
  const identity=await chatIdentity(request);
  if(!identity)return Response.json({error:'Recargá la página para iniciar una conversación.'},{status:400});
  const {conversation,owner}=identity;
  if(path==='/api/history'&&request.method==='GET'){
    const query=await env.DB.prepare('SELECT user_text,reply,model FROM chat_turns WHERE owner_hash=? AND conversation=? AND status=200 ORDER BY turn_id').bind(owner,conversation).all();
    return Response.json({messages:query.results.flatMap(t=>[{role:'user',content:t.user_text},{role:'assistant',content:t.reply,model:t.model}])},{headers:{'Cache-Control':'no-store'}});
  }
  if(path!=='/api/chat'||request.method!=='POST')return Response.json({error:'Método inválido.'},{status:405});
  let messages;
  try{messages=await request.clone().json();}catch{return Response.json({error:'Mensaje inválido.'},{status:400});}
  const last=Array.isArray(messages)?messages.at(-1):null;
  if(last?.role!=='user'||typeof last.content!=='string'||!last.content.trim()||last.content.length>6000)return Response.json({error:'Mensaje inválido.'},{status:400});
  const response=await groq(request,env,path);
  let data=await response.clone().json();
  if(response.ok){
    let action;
    try{action=JSON.parse(data.text.replace(/^\s*```(?:json)?\s*|```\s*$/g,''));}catch{/* El diálogo normal también admite texto libre. */}
    if(action?.action){
      try{const result=await chatAction(request,env,action); if(result)data={...data,...result}; else data.text='Podés pedirme que revise el aviso o busque coincidencias.';}
      catch{data={...data,text:'No pude consultar las coincidencias ahora. Podés pedirme que vuelva a buscar.'};}
    }else{
      // Los modelos a veces adjuntan la extracción a una pregunta. Guardar sólo
      // el diálogo evita que el bloque aparezca también al recargar el historial.
      data.text=(action&&typeof action==='object'?'':data.text.replace(/```(?:json\b|(?=\s*[{\[]))[\s\S]*?(?:```|$)/gi,'')).trim()
        || 'No pude preparar el siguiente paso. Podés pedirme que revise lo que ya me contaste.';
    }
  }
  // Capture failures too: a provider outage and a poor answer need different fixes.
  await env.DB.prepare('INSERT INTO chat_turns(conversation,owner_hash,created_at,model,prompt_version,user_text,reply,status,context_count) VALUES(?,?,?,?,?,?,?,?,?)')
    // Persist the responder, not the preferred model: fallback attribution must
    // survive reloads. A failed cascade has no responding model.
    .bind(conversation,owner,Date.now(),data.model??'none',CHAT_PROMPT_VERSION,last.content,data.text??data.error,response.status,messages.length).run();
  return response.ok?Response.json(data,{headers:{'Cache-Control':'no-store'}}):response;
}
