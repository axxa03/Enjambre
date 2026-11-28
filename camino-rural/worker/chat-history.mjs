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
  const data=await response.clone().json();
  // Capture failures too: a provider outage and a poor answer need different fixes.
  await env.DB.prepare('INSERT INTO chat_turns(conversation,owner_hash,created_at,model,prompt_version,user_text,reply,status,context_count) VALUES(?,?,?,?,?,?,?,?,?)')
    // Persist the responder, not the preferred model: fallback attribution must
    // survive reloads. A failed cascade has no responding model.
    .bind(conversation,owner,Date.now(),data.model??'none',CHAT_PROMPT_VERSION,last.content,data.text??data.error,response.status,messages.length).run();
  return response;
}
