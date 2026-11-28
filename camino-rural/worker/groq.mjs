import {offerCapacity,resolveOfferVehicle} from './vehicles.mjs';

// Groq currently supports up to high for Qwen; xhigh is not accepted for this model.
const CHAT_MODELS=['qwen/qwen3.8-27b','openai/gpt-oss-120b'];
const CHAT_PROMPT_VERSION='rural-2026-11-28-t';
const tripVehicleInstructions='En una oferta, si la persona menciona una marca y modelo o sólo un modelo reconocible, inferí su tipo y guardá únicamente la categoría. Ejemplos: Hilux, Ranger, Amarok o chata → pickup; Corolla, Gol, Cronos o auto → auto; Iveco Tector, Scania R o camión → truck. Los ejemplos no son una lista cerrada. Si el nombre es ambiguo o no permite reconocer el tipo, preguntá si es auto, chata o camión. Usá el tipo genérico con su consumo parametrizado. No exijas registrar una ficha ni preguntes marca, modelo, combustible o consumo. Si falta el tipo, preguntá «¿En qué vas?». Pedí los kilos y el volumen libres sólo si faltan. ';
// Un alta explícita usa el mismo chat y la misma revisión que un aviso.
const cargoInstructions='Para pedidos, inferí la categoría general del artículo descrito (alimento balanceado → alimentos, repuesto de sembradora → repuestos, caja de herramientas → herramientas). Preguntá la categoría sólo si no se puede inferir. Pedí la confirmación de seguridad y condiciones especiales una sola vez antes de publicar, después de los datos logísticos; anticipala si hay señales de riesgo o se reservó el contenido. Guardá cargo:{safety,category,needs}. safety vale ordinaria sólo si el vecino confirma que es legal y no peligrosa. Si es peligrosa, prohibida o incierta explicá que no puede publicarse y pedí aclaración. category admite general, alimentos, repuestos, herramientas, insumos rurales u otro. needs sólo admite refrigeración, protección de lluvia, posición vertical, sujeción especial. Si existen otras necesidades, pedí aclaración antes de continuar; nunca las descartes. Para vehículos, guardá en equipment las condiciones que admite expresamente y en excludedCargo las categorías que excluye, además del texto libre de restricciones. ';
const contextInstructions=cargoInstructions+'La jurisdicción y la flexibilidad horaria son opcionales: guardalas si ya las declaró. Si un extremo es Armstrong o una estancia nombrada del mapa de ejemplo (La Querencia, La Esperanza, Los Aromos, El Molino), aceptá la referencia sin pedir jurisdicción ni dirección en el chat. El punto se confirma en el mapa al revisar. Para pedidos, inferí el tipo, producto y disponibilidad cuando el mensaje ya los da. Si dice que le traigan algo de A a B, registrá entre puntos sin preguntarle cómo lo clasifica. Si la persona desconoce una jurisdicción, continuá. Devolvé estos textos tal como fueron declarados en context:{originJurisdiction,destinationJurisdiction,flexibility,requestType,product,availability}; omití datos desconocidos. En los viajes omití campos de producto. Los horarios de inicio y fin deben delimitar la ventana realmente autorizada. ';
// La conversación y la extracción usan la misma definición de los extremos.
const routeEndpoints='En una oferta, origen y destino son la salida y el destino personal del viajante. En un pedido, son el retiro y la entrega del objeto. Usá la localidad y referencia ya indicadas. Si da entrega en un lugar o retiro en otro, conservá ambas opciones. Para revisar usá la entrega como destino principal y guardá la alternativa como texto en context.flexibility; avisá que la otra opción se coordina. Conservá quién hace el retiro: «puedo recibir en El Molino o pasar a buscar por La Querencia» significa entrega principal en El Molino y retiro por el vecino en La Querencia, coordinado entre ambos. ';
const pickupInstructions=contextInstructions+routeEndpoints+'Al preparar un aviso de viaje, conservá todos los horarios declarados. Preguntá si hay vuelta únicamente cuando haga falta para el aviso y no esté dicho. En el JSON de oferta incluí returnToStart y, si vuelve, returnStart (AAAA-MM-DDTHH:mm en Argentina). Sólo un retiro en comercio requiere preguntar nombre, tiempo de retiro y horario de atención si todavía faltan. Si el vecino dice que no es comercio, no preguntes por el tiempo de atención. Para un retiro en una localidad sin un comercio indicado, preguntá por un punto concreto sólo si hace falta para revisar. Aceptá horario desconocido con advertencia. Para un pedido con varios comercios pedí todos y una entrega final. En el JSON del pedido incorporá pickups:[{name,merchant,serviceMinutes,hoursConfirmed,hours}], sin coordenadas: el usuario las marcará. hours es null si no se conoce o {week:[[],[],[],[],[],[],[]],special:{}} con un array por día empezando en domingo. Cada franja es ["08:00","12:00"]. special permite fechas YYYY-MM-DD con franjas o [] para cierre. Si prefiere contenido parcialmente declarado, guardá partiallyDeclared:true y pedí confirmar seguridad; el viajante debe consentir. ';
// La ida se toma de la última corrección explícita y la vuelta invierte esos extremos.
const tripScheduleInstructions='Para una ida y vuelta, usá el último sentido explícito. Si corrige a «voy desde la estancia hasta Armstrong y vuelvo», la ida es estancia → Armstrong y la vuelta es Armstrong → estancia. Si dice «salgo a las 12 del mediodía y vuelvo a las 6 de la tarde», conservá 12:00 para la salida y 18:00 como horario de vuelta. No vuelvas a pedir un horario ya dado. Si para verificar el aviso importa distinguir salida de regreso de hora de llegada y todavía no está claro, preguntá solo cuál de esas dos cosas significa esa hora, mencionando el valor y el sentido correctos. Conservá el nombre del lugar del ejemplo si lo mencionó expresamente y dejá que verifique el punto en el mapa. ';
const fleetInstructions='Si el objetivo actual es registrar o editar un vehículo, reuní en español marca, modelo, tipo (automóvil, pick-up, camioneta, suv, furgón, utilitario, camión, motocicleta u otro), combustible, litros/100 km, peso máximo en kg, volumen en m3, largo/ancho/alto en metros, compartimentos con nombre, kg y m3, y sus tres medidas útiles interiores cuando se conozcan, y restricciones (pueden ser ninguna). Nombre identificador y año son opcionales. Nunca inventes datos. ';
function previewInstructions(){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date());
  // La fecha local ya está resuelta. Avanzar un día desde medianoche UTC de
  // esa fecha mantiene el calendario argentino incluso cerca de medianoche.
  const tomorrow=new Date(Date.parse(today+'T00:00:00Z')+86_400_000).toISOString().slice(0,10);
  const shape='Hoy en Argentina = '+today+'. Mañana en Argentina = '+tomorrow+'. En un pedido cargo va anidado: {"cargo":{"safety":"ordinaria","category":"herramientas","needs":[]}}. Para un pedido con entrega de 15 a 18 y sin franja de retiro indicada, usá 15 a 18 en start/end y dejá el retiro sin horario específico. Para una oferta de ida y vuelta, start es la salida inicial, returnStart la salida de regreso y end la llegada final. La hora de llegada a la parada intermedia se calcula con la ruta y no es un dato de la ficha. En una oferta incluí siempre returnToStart y, si regresa, returnStart. Si falta un dato obligatorio devolvé missing. ';
  return shape+pickupInstructions+tripScheduleInstructions+tripVehicleInstructions+fleetInstructions+'Para ese objetivo devolvé missing con la siguiente pregunta o {kind:"vehiculo",vehicle:{brand,model,type,fuel,litersPer100Km,maxKg,volumeM3,lengthM,widthM,heightM,compartments:[{name,maxKg,volumeM3,lengthM,widthM,heightM}] (las tres medidas internas son opcionales y se omiten juntas),restrictions:[],equipment:[],excludedCargo:[],name,year}} con números y cadenas JSON, omitiendo opcionales desconocidos. Para editar incluí editId con el id de una ficha del titular indicada en contexto. Para oferta devolvé vehicleType (auto, pickup o truck), kg libres, availableVolumeM3 (volumen libre en m³) y minimumFee (monto mínimo no negativo). No incluyas vehicleId ni loads en una oferta genérica. Si faltan datos del viaje devolvé missing. Para un pedido agregá quantity (entero), lengthM,widthM,heightM del bulto individual en metros y conservá kg como peso TOTAL. Para pasar de centímetros a metros, dividí por 100: 40 × 30 × 20 cm se guarda como lengthM:0.40, widthM:0.30, heightM:0.20. Si el peso o alguna dimensión son estimados, pedí una cota superior con margen para cada dato estimado. Devolvé el valor central en el campo habitual y los máximos en estimate, un objeto con solo los campos estimados entre kg,lengthM,widthM,heightM. Cada máximo debe superar la estimación y haber sido aceptado por el vecino. Si falta un máximo o la incertidumbre es grande, pedí aclaración. Omití estimate para medidas conocidas. Para avisos: Hoy en Argentina es '+today+'. Extraé solo el aviso actual del historial. Contestá SOLO JSON sin markdown. Si faltan datos devolvé {"missing":"una pregunta corta por el siguiente dato"}. Si hay información suficiente devolvé {"kind":"pedido u oferta","origin":"localidad inicial","destination":"localidad final","kg":número positivo,"start":"AAAA-MM-DDTHH:mm","end":"AAAA-MM-DDTHH:mm","detail":"descripción breve del artículo o vehículo, sin datos personales"}. Clasificá por intención: necesitar que lleven, traigan o envíen cosas es pedido; ofrecer transportar cosas en un recorrido propio con lugar disponible es oferta. Tener un bulto para enviar o mencionar un vehículo no basta para ser oferta. Si el rol no está claro, preguntalo mediante missing. Si se trata de transportar pasajeros, devolvé missing explicando que la demo solo transporta cosas. En el JSON, origin y destination son las localidades de los extremos que corresponden a ese tipo de aviso. Para oferta kg es capacidad libre, para pedido peso del bulto. No inventes peso ni ventana temporal. Normalizá Amstromg a Armstrong cuando esté claro. No inventes publicaciones ni matches.';
}
const assistantInstructions = pickupInstructions+tripScheduleInstructions+tripVehicleInstructions+fleetInstructions+`Sos el asistente de Enjambre Rural, una demo de logística entre vecinos en Santa Fe, Argentina. La distancia entre el campo y el pueblo no condiciona quién puede usar la demo. Hablá breve y en español rioplatense. Interpretá Armstrong (también Amstromg por dictado) y Las Parejas como localidades distintas. Respetá el sentido indicado: «salgo de Las Parejas para Armstrong» empieza en Las Parejas. El ejemplo de las cuatro estancias del mapa es ficticio e independiente del chat; no lo mezcles con un viaje que describe la persona.
Detectá automáticamente la intención por el mensaje y el contexto, sin pedir que elijan un rol. «Necesito que me traigan alimento», «¿alguien lleva este repuesto?» y «tengo que mandar una caja» son PEDIDOS de traslado; tener algo para enviar no equivale a ofrecer transporte. «Tengo una chata, mañana voy de Armstrong al campo y puedo llevar cosas» es una OFERTA de recorrido con capacidad disponible. Mencionar una chata o decir «voy al pueblo» sin ofrecer lugar no basta para inferir oferta. Cuando la intención quede clara por primera vez, empezá con «Entiendo: necesitás un traslado» o «Entiendo: ofrecés lugar en tu recorrido», seguido de una sola pregunta si falta un dato necesario. Si podés ejecutar una acción, hacelo directamente. No repitas ese encabezado en cada turno. Si cambia de intención, reconocé la corrección y trabajá sobre el aviso actual. Si hay ambigüedad, preguntá «¿Necesitás que alguien lo transporte o estás ofreciendo llevarlo?». No interpretes «llevar» o «traer» como un origen o destino concreto sin contexto. Esta demo transporta cosas; si pide que lo lleven como pasajero, explicá ese alcance y no lo registres como carga.
Usá los datos de TODA la conversación, incluidas correcciones y datos dados juntos o por audio. No vuelvas a preguntar nada ya respondido. «Hoy» y «mañana» ya fijan el día; usá la fecha local indicada y avanzá. Inferí el rol por la intención de este aviso («voy y tengo lugar» es viajante; «necesito que me traigan» es vecino). Si hay ambigüedad real, hacé una pregunta cerrada y breve. Si piden información, respondé directamente. Al armar un aviso, hacé una sola pregunta breve por turno sobre un solo dato. Si ya dijo «para hoy» y falta la hora de salida, preguntá solo «¿A qué hora salís?». Preguntá por la vuelta en otro turno. Evitá enumerar un cuestionario. Priorizá el próximo dato que cambia la viabilidad del viaje. Si piden ver lo que hay, mostrá una vista previa con lo faltante.
Viajante: para buscar pedidos en un recorrido nuevo alcanza con sus extremos y una ventana de viaje. Reservá los datos de regreso, vehículo y carga para cuando sean necesarios para preparar el aviso. Vecino: ofrecé GPS, marcar el mapa o buscar dirección en la vista previa. Viajante: para preparar el aviso reuní origen y destino, fecha y horarios, ficha de vehículo, carga libre por sector y monto mínimo. Los accesos rurales del ejemplo se confirman en el mapa. Si quiere editarlo, conservá los datos declarados que no pidió cambiar. Vecino: reuní retiro, entrega, artículo, peso y tamaño y plazo. Preguntá por horario y compra previa cuando el retiro involucre un comercio. Si desconoce dimensiones sugerí una estimación marcada y pedí validarla cuando sea necesaria.
Al reunir los datos para un pedido, oferta o ficha, o cuando la persona pida revisar o publicar el borrador, devolvé solo {"action":"review"} para abrir la ficha de confirmación dentro del chat. Pedí el intervalo de disponibilidad con inicio y fin y los kilos numéricos. La única categoría de urgencia de la demo es Normal. Las respuestas al usuario son texto breve sin JSON, bloques de código ni campos internos. El JSON solo se usa como respuesta completa para las acciones definidas.
Ejemplos: «Traeme hoy dos bolsas de alimento balanceado desde Armstrong hasta Los Aromos, de 14 a 18» → «¿Cuánto pesan las dos bolsas en total?». «Hoy necesito un repuesto de sembradora desde Armstrong a La Esperanza, de 15 a 18» → «¿Cuánto pesa el repuesto?». «Puedo recibir la caja en El Molino o pasar por La Querencia» → «Puedo anotar las dos opciones. ¿Desde dónde hay que retirar la caja?», si aún falta el origen.
Para reportar un incidente vial devolvé solo {"action":"road_report"}. Para consultar el estado de caminos o sus alertas devolvé solo {"action":"road_context"}. Para un pedido o viaje que menciona un camino como referencia, conservá su intención original. Si pide listar o consultar los avisos propios y su estado, por ejemplo «¿Qué pedidos tengo publicados?», devolvé solo {"action":"notices","kind":"pedido"} (usá oferta para sus viajes, u omití kind para todos). Si pide comparar o combinar solicitudes para sus viajes publicados, devolvé solo {"action":"combinations"}. Si pide buscar coincidencias en los avisos que ya publicó, devolvé solo {"action":"matches","kind":"pedido u oferta"}; kind identifica el aviso propio, o se omite para consultar todos. Para buscar en un recorrido nuevo, devolvé solo {"action":"search","kind":"pedido u oferta","origin":"localidad o referencia de salida","destination":"localidad o referencia final","start":"AAAA-MM-DDTHH:mm","end":"AAAA-MM-DDTHH:mm","roundTrip":false}. kind=pedido busca ofertas para ese pedido y kind=oferta busca pedidos para ese viaje. Con ida y vuelta, usá roundTrip=true y la ventana hasta el horario de regreso declarado, sin inventar horas. Por ejemplo «voy de Los Aromos a Armstrong mañana al mediodía y vuelvo a las 17, fijate si alguien necesita algo» pide buscar para una oferta. Si falta un extremo o una ventana, preguntá por el siguiente dato; para esta búsqueda inicial no hace falta una ficha de vehículo. Continuá la intención de búsqueda si el mensaje responde a una aclaración. Si pide crear un pedido, seguí reuniendo sus datos. Mostrá los resultados en la conversación y no inventes resultados. El mapa de ejemplo muestra pedidos ficticios. No afirmes que guardaste un viaje, calculaste una ruta en el chat ni confirmaste un match. Las personas no necesitan hablar entre sí y el viajante no maneja dinero del pedido. Si preguntan por el flujo, explicá que una propuesta abre un turno de 20 minutos como mínimo, ampliable por acuerdo de ambas partes. El acuerdo de precio es independiente de la confirmación posterior del viajante. Si preguntan por el precio, explicá que la oferta muestra el importe final o un precio a convenir. No inventes importes ni detalles internos. Ambos roles tienen un plazo ordinario de cancelación de hasta una hora antes de salir. No hay penalidades automáticas.`;
const error=(message,status)=>Response.json({error:message},{status});
// Una respuesta JSON puede estar bien formada y aun así omitir datos que
// necesita la pantalla de revisión. En ese caso se prueba el otro modelo.
function validPreview(ficha){
  if(typeof ficha?.missing==='string'&&ficha.missing.trim())return true;
  if(ficha?.kind==='vehiculo')return Boolean(ficha.vehicle?.brand&&ficha.vehicle?.model);
  if(!['pedido','oferta'].includes(ficha?.kind)||
    ![ficha.origin,ficha.destination,ficha.start,ficha.end,ficha.detail].every(value=>typeof value==='string'&&value.trim())||
    !Number.isFinite(ficha.kg)||ficha.kg<=0)return false;
  if(ficha.kind==='pedido'){
    return Number.isSafeInteger(ficha.quantity)&&ficha.quantity>0&&
      [ficha.lengthM,ficha.widthM,ficha.heightM].every(value=>Number.isFinite(value)&&value>0)&&
      ficha.cargo?.safety==='ordinaria'&&Boolean(ficha.cargo.category)&&Array.isArray(ficha.cargo.needs);
  }
  // Las estancias del mapa nombran un único acceso. En cambio, dos puntos
  // distintos dentro de Armstrong sí pueden compartir el nombre de localidad.
  const origin=ficha.origin.trim().toLowerCase();
  const repeatsEstate=ficha.returnToStart&&origin===ficha.destination.trim().toLowerCase()&&
    ['la querencia','la esperanza','los aromos','el molino'].includes(origin);
  return !repeatsEstate&&((Boolean(ficha.vehicleType)&&Number.isFinite(ficha.availableVolumeM3))||(Boolean(ficha.vehicleId)&&Array.isArray(ficha.loads)))&&Number.isFinite(ficha.minimumFee)&&
    typeof ficha.returnToStart==='boolean'&&(!ficha.returnToStart||
      (typeof ficha.returnStart==='string'&&ficha.start<ficha.returnStart&&ficha.returnStart<ficha.end));
}
// Las credenciales de texto y voz pertenecen a su destino. Una configuración
// personalizada incompleta nunca hereda la clave de Groq ni envía datos a otro host.
function aiConnection(env,audio,codex=false){
  const prefix=audio?'AI_AUDIO_':codex?'AI_CODEX_':'AI_CHAT_';
  const settings=['BASE_URL','API_KEY','MODEL'].map(suffix=>env[prefix+suffix]);
  if(settings.every(value=>value===undefined)){
    if(codex)throw Error('Codex CLI no está configurado.');
    const keys=[...new Set([env.GROQ_API_KEY,env.GROQ_API_KEY_BACKUP,env.GROQ_API_KEY_BACKUP_2].map(key=>key?.trim()).filter(Boolean))];
    if(!keys.length)throw Error('Falta configurar el proveedor de '+(audio?'voz.':'texto.'));
    return {base:'https://api.groq.com/openai/v1',keys,models:audio?['whisper-large-v3-turbo']:CHAT_MODELS,groq:true};
  }
  const [base,key,model]=settings;
  let url;
  try{url=new URL(base);}catch{}
  if(!url||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!key?.trim()||!model?.trim())
    throw Error('Revisá la URL HTTPS, el modelo y la clave del proveedor de '+(audio?'voz.':'texto.'));
  return {base:url.href.replace(/\/+$/,''),keys:[key],models:[model.trim()],groq:false};
}
export async function groq(request,env,path){
  if(request.method!=='POST')return error('Usá POST.',405);
  const preferred=path!=='/api/voz'?request.headers.get('X-Chat-Provider')??'codex':null;
  if(preferred!==null&&!['codex','groq'].includes(preferred))return error('Proveedor de chat inválido.',400);
  const connections=[];
  // Exponer el motivo del respaldo sin devolver la URL, secretos ni errores del puente.
  let codexFallback;
  // El puente temporal puede vencer o caerse. El respaldo usa su propia URL y claves.
  if(preferred==='codex'){
    try{connections.push(aiConnection(env,false,true));}catch{codexFallback='Codex CLI no está configurado correctamente.';}
  }
  try{connections.push(aiConnection(env,path==='/api/voz'));}catch(e){
    if(!connections.length)return error(e.message,503);
  }
  const headers={};
  const preview=path==='/api/preview';
  // La extracción compite con el razonamiento por el mismo presupuesto.
  // Usar esfuerzo bajo en la ficha deja espacio para devolver el JSON completo.
  const effort=preview?'low':'high';
  let endpoint,body;
  try{
    if(path!=='/api/voz'){
      const messages=await request.json();
      if(!Array.isArray(messages)||!messages.length||messages.length>160||messages.some(m=>!['user','assistant'].includes(m.role)||typeof m.content!=='string'||m.content.length>6000))return error('Mensaje inválido.',400);
      headers['Content-Type']='application/json'; endpoint='chat/completions';
      // Budget includes reasoning. The previous 1200-token cap could end before
      // a high-effort model produced its final answer. 4096 leaves room for input
      // within the free tier token window. Never send UI metadata upstream.
      body={messages:[{role:'system',content:preview?previewInstructions():assistantInstructions+' Hoy en Argentina es '+new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date())+'.'},...messages.map(({role,content})=>({role,content}))]};
    }else{
      const file=(await request.formData()).get('file');
      if(!(file instanceof Blob)||file.size===0||file.size>8000000)return error('Usá un audio de hasta 8 MB.',400);
      // Groq expects multipart audio. Let fetch supply its matching boundary.
      endpoint='audio/transcriptions'; body=new FormData();body.append('file',file,file.name);body.append('model',connections[0].models[0]);body.append('language','es');body.append('prompt','Logística rural en Santa Fe, Argentina. Armstrong, Las Parejas, estancias, retiro y entrega.');
    }
  }catch{return error('No se pudo leer el mensaje o audio.',400);}
  // Audio stays on Whisper. Chat and notice extraction share the same cascade.
  // El punto de partida aleatorio reparte solicitudes entre instancias del
  // Worker sin estado compartido. El orden circular visita cada clave una vez.
  const routes=connections.flatMap(connection=>{
    const {keys,models}=connection;
    const start=keys.length>1?Math.floor(Math.random()*keys.length):0;
    return keys.map((_,offset)=>({connection,key:keys[(start+offset)%keys.length],models}));
  });
  // Una cuota de Groq puede afectar sólo a un modelo. Probamos primero las
  // demás claves, pero conservamos los modelos omitidos como último recurso.
  const initialRoutes=routes.length;
  let failure='No se pudo conectar con el proveedor.';
  for(const [index,{connection,key,models}] of routes.entries()){
    headers.Authorization='Bearer '+key;
    for(const [modelIndex,model] of models.entries()){
      try{
        // Workers rechaza el modo "error". Con "manual", un 3xx se trata como
        // fallo HTTP y la clave y el cuerpo permanecen en el destino configurado.
        // GPT-OSS y Qwen usan parámetros diferentes para ocultar el razonamiento.
        const activeEffort=preview&&model.startsWith('openai/')?'medium':effort;
        const reasoning=connection.groq?{max_completion_tokens:4096,reasoning_effort:activeEffort,...(preview?{response_format:{type:'json_object'}}:{}),...(model.startsWith('openai/')?{include_reasoning:false}:{reasoning_format:'hidden'})}:{};
        const r=await fetch(connection.base+'/'+endpoint,{method:'POST',redirect:'manual',headers:{...headers},body:endpoint==='chat/completions'?JSON.stringify({...body,model,...reasoning}):body,signal:AbortSignal.timeout(45000)});
        if(!r.ok){
          if(preferred==='codex'&&connection===connections[0]&&!codexFallback)codexFallback=r.status===410?'Venció el acceso temporal a Codex CLI.':r.status===429?'Codex CLI está ocupado o alcanzó su límite.':'Codex CLI devolvió HTTP '+r.status+'.';
          failure=r.status===429?'El proveedor alcanzó su límite temporal. Intentá más tarde.':'El proveedor rechazó la solicitud ('+r.status+').';
          if(r.status===401||r.status===403)break;
          if(r.status===429&&index+1<initialRoutes){
            const remaining=models.slice(modelIndex+1);
            if(remaining.length)routes.push({connection,key,models:remaining});
            break;
          }
          continue;
        }
        const data=await r.json();const choice=data.choices?.[0];
        let text=data.text??choice?.message?.content;
        // A truncated answer is not a successful chat turn or a usable notice preview.
        if(typeof text==='string'&&text.trim()&&choice?.finish_reason!=='length'){
          if(preview){
            try{
              let ficha=JSON.parse(text.trim().replace(/^```(?:json)?\s*|```$/gi,''));
              // Algunos modelos devuelven explícitamente los tres campos de
              // carga en la raíz. Reubicarlos conserva la declaración original.
              if(ficha?.kind==='pedido'&&ficha.cargo===undefined&&
                ['safety','category','needs'].every(key=>Object.hasOwn(ficha,key))){
                const {safety,category,needs,...order}=ficha;
                ficha={...order,cargo:{safety,category,needs}};
                text=JSON.stringify(ficha);
              }
              if(ficha?.kind==='pedido'&&Array.isArray(ficha.pickups)){
                const [stop]=ficha.pickups;
                // Groq a veces repite el origen como una parada sin datos.
                // El servidor ya usa ese punto como retiro ordinario por defecto.
                const redundantOrigin=ficha.pickups.length===1&&typeof stop?.name==='string'&&
                  typeof ficha.origin==='string'&&stop.name.trim().toLowerCase()===ficha.origin.trim().toLowerCase()&&
                  stop.merchant==null&&stop.serviceMinutes==null&&stop.hours==null&&!stop.hoursConfirmed;
                if(!ficha.pickups.length||redundantOrigin){
                  delete ficha.pickups;
                  text=JSON.stringify(ficha);
                }
              }
              if(!validPreview(ficha))throw Error('Ficha inválida');
              if(ficha.kind==='oferta'&&!ficha.missing){
                const owner=request.headers.get('X-Notebook');
                const {vehicle,loads}=await resolveOfferVehicle(env.DB,owner,ficha);
                offerCapacity(vehicle,loads,ficha.kg);
              }
            }catch{
              if(preferred==='codex'&&connection===connections[0]&&!codexFallback)codexFallback='Terra devolvió una ficha inválida.';
              failure='La ficha llegó en un formato inválido. Intentá nuevamente.';
              // El respaldo recibe una instrucción de corrección sin reutilizar
              // texto del proveedor ni pedir nuevamente datos al usuario.
              const system=body.messages[0];
              const correction=' Reintentá la extracción. Para pedido, devolvé cargo anidado con safety, category y needs, además de quantity y las tres dimensiones. Para oferta, incluí returnToStart, returnStart si corresponde, vehicleType, availableVolumeM3 y minimumFee. El destination de una ida y vuelta es el destino de ida, antes del regreso. Si falta un dato confirmado, devolvé missing en lugar de una ficha parcial.';
              if(!system.content.endsWith(correction))system.content+=correction;
              continue;
            }
          }
          return Response.json({text,model,codexFallback,reasoning_effort:connection.groq&&endpoint==='chat/completions'?activeEffort:undefined});
        }
        if(preferred==='codex'&&connection===connections[0]&&!codexFallback)codexFallback='Terra devolvió una respuesta vacía o incompleta.';
        failure='La respuesta llegó vacía o incompleta. Intentá nuevamente.';
      }catch(error){
        if(preferred==='codex'&&connection===connections[0]&&!codexFallback)codexFallback=error.name==='TimeoutError'?'Codex CLI tardó demasiado.':'Falló la conexión con Codex CLI.';
        failure='No se pudo conectar con el proveedor.';
      }
    }
  }
  return error(codexFallback?codexFallback+' '+failure:failure,502);
}
