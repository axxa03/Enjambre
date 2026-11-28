const points = {
  town: [-32.782, -61.602],
  farm: [-32.736, -61.734],
  delivery: [-32.753, -61.703],
};

// Fictional people and events. Coordinates indicate approximate areas and
// the route overlay uses the existing road capture for the example.
const timeline = [
  {name: 'Elena · viajante ficticia', text: 'Paso por Armstrong mañana y tengo lugar en la chata.', type: 'Viaje', point: 'farm'},
  {name: 'Asistente', text: '¿A qué hora salís y cuánto peso podés llevar?'},
  {name: 'Elena · viajante ficticia', text: 'Salgo a las 9, vuelvo al mediodía y puedo llevar 50 kg.'},
  {name: 'Asistente', text: 'Tu viaje sale del campo a las 9 y vuelve desde Armstrong al mediodía. ¿Lo publicamos con 50 kg disponibles?'},
  {name: 'Elena · viajante ficticia', text: 'Sí, confirmo el viaje.', type: 'Viaje publicado', point: 'town', route: true},
  {name: 'Raúl · vecino ficticio', text: 'Necesito retirar un repuesto de 12 kg en Armstrong y recibirlo en La Esperanza mañana.', type: 'Pedido', point: 'delivery'},
  {name: 'Asistente', text: '¿Ya está reservado y podés recibirlo entre las 12 y las 14?'},
  {name: 'Raúl · vecino ficticio', text: 'Sí a las dos. Confirmo el pedido.', type: 'Pedido publicado', point: 'delivery'},
  {name: 'Asistente', text: 'El viaje de Elena pasa cerca del retiro y la entrega. Hay capacidad para el repuesto.', type: 'Coincidencia'},
  {name: 'Raúl · vecino ficticio', text: 'Propongo $9.000 por el traslado.', type: 'Propuesta'},
  {name: 'Elena · viajante ficticia', text: 'Puedo llevarlo por $10.000 y entregar entre las 12 y las 13.', type: 'Contraoferta'},
  {name: 'Raúl · vecino ficticio', text: 'Acepto el precio y el horario.'},
  {name: 'Elena · viajante ficticia', text: 'Confirmo que tengo lugar y acepto el traslado.', type: 'Traslado confirmado', route: true},
  {name: 'Sofía · vecina ficticia', text: 'Hay agua en el camino cerca del acceso a La Esperanza. Se puede pasar despacio.'},
  {name: 'Asistente', text: 'Revisá el punto aproximado y confirmá el aviso de inundación con paso difícil.'},
  {name: 'Sofía · vecina ficticia', text: 'Confirmo el aviso.', type: 'Aviso de camino', point: 'delivery'},
  {name: 'Asistente', text: 'El aviso queda cerca de la entrega. Elena y Raúl reciben un mensaje para que puedan coordinar. El recorrido sigue sin cambios.', type: 'Notificación simulada'},
];

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const metrics = [
  ['Viaje publicado', 'Viajes publicados', '↗'],
  ['Pedido publicado', 'Pedidos publicados', '▣'],
  ['Traslado confirmado', 'Traslados confirmados', '✓'],
  ['Aviso de camino', 'Avisos de caminos', '!'],
];
const intervals = {normal: 1100, fast: 550};
const durationText = {normal: 'unos 20 segundos', fast: 'unos 12 segundos'};
const eventTone = {
  'Pedido': 'tone-info',
  'Pedido publicado': 'tone-info',
  'Aviso de camino': 'tone-caution',
  'Notificación simulada': 'tone-caution',
};

function icon(glyph, className = 'home-icon') {
  const node = element('span', glyph, className);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

export function mountArmstrongActivity(container, leaflet) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Única consulta de datos del relato. Los pasos no publican ni contactan al chat.
  const capture = fetch('/armstrong.json')
    .then(response => response.ok ? response.json() : null)
    .catch(() => null);

  const indicators = element('dl', '', 'activity-indicators');
  indicators.setAttribute('aria-label', 'Indicadores de la demostración');
  const totals = new Map(metrics.map(([type, label, glyph]) => {
    const card = element('div');
    const value = element('dd', '0');
    card.append(element('dt', label), icon(glyph, type === 'Aviso de camino' ? 'home-icon road-icon' : 'home-icon'),
      value, element('span', 'Demostración', 'home-badge'));
    indicators.append(card);
    return [type, {node: value, count: 0, frame: undefined}];
  }));

  const actions = element('div', '', 'bar');
  const status = element('p', '', 'activity-status');
  status.setAttribute('role', 'status');
  const controls = element('div', '', 'activity-controls');
  controls.append(actions, status);
  const speedLabel = element('label', 'Velocidad');
  const speed = element('select');
  for (const [value, label] of [['normal', 'Normal'], ['fast', 'Rápida']]) {
    const option = element('option', label);
    option.value = value;
    speed.append(option);
  }
  speedLabel.append(speed);

  const conversations = element('section', '', 'activity-conversations');
  const peopleList = element('div', '', 'conversation-list');
  conversations.append(element('h3', 'Conversaciones'), element('p', 'Un agente para cada vecino', 'section-caption'), peopleList);
  const people = new Map(['Elena', 'Raúl', 'Sofía'].map(person => {
    const card = element('article', '', 'conversation-card');
    const head = element('div', '', 'conversation-head');
    const avatar = icon(person[0], 'conversation-avatar');
    avatar.dataset.person = person;
    head.append(avatar, element('strong', person), element('span', 'Demostración', 'home-badge'));
    const latest = element('p', 'Todavía sin mensajes.');
    const reply = element('p', '', 'conversation-reply');
    const typing = element('p', '', 'conversation-typing');
    reply.hidden = typing.hidden = true;
    card.append(head, latest, reply, typing);
    peopleList.append(card);
    return [person, {latest, reply, typing}];
  }));

  const scenePanel = element('section', '', 'activity-scene');
  const mapHead = element('div', '', 'section-head');
  const mapBadge = element('span', '', 'home-badge');
  mapHead.append(element('h3', 'La comunidad en movimiento'), mapBadge);
  const mapNode = element('div', '', 'activity-map');
  mapNode.setAttribute('aria-label', 'Mapa de la demostración en Armstrong');
  scenePanel.append(mapHead, mapNode);

  const events = element('section', '', 'activity-events');
  const activity = element('ol', '', 'activity-feed');
  activity.setAttribute('aria-label', 'Actividad simulada, de más reciente a más antigua');
  const empty = element('p', 'Los mensajes y los hitos aparecen al iniciar.', 'section-caption');
  events.append(element('h3', 'Actividad'), element('p', 'Coordinación en tiempo real', 'section-caption'), empty, activity);
  const details = element('div', '', 'activity-details');
  // El orden del DOM coincide con el orden de lectura y de foco en pantallas chicas.
  details.append(scenePanel, events, conversations);
  container.append(indicators, controls, details);

  let index = 0;
  let timer;
  let playing = false;
  let begun = false;
  let revision = 0;
  let lastPerson;
  let route;
  let map, layers;
  if (leaflet) {
    map = leaflet.map(mapNode).setView(points.town, 11);
    globalThis.roadTileLayer(leaflet).addTo(map);
    layers = leaflet.layerGroup().addTo(map);
  } else {
    mapNode.append(element('p', 'No se pudo cargar el mapa de Armstrong.'));
  }

  function button(label, click) {
    const control = element('button', label);
    control.type = 'button';
    control.onclick = click;
    actions.append(control);
    return control;
  }

  const start = button('▶ Iniciar simulación', play);
  start.className = 'primary';
  const pause = button('Pausar', stop);
  const resume = button('Continuar', play);
  const step = button('Avanzar un paso', () => scheduleStep(false));
  button('Reiniciar', reset);
  actions.append(speedLabel);
  speed.addEventListener('change', refresh);

  function refresh() {
    const finished = index === timeline.length;
    start.disabled = begun;
    pause.disabled = !playing;
    resume.disabled = playing || !begun || finished || timer !== undefined;
    step.disabled = playing || finished || timer !== undefined;
    const state = playing ? 'En marcha' : finished ? 'Finalizada' : 'En espera';
    scenePanel.dataset.state = playing ? 'running' : 'idle';
    mapBadge.textContent = state;
    mapBadge.classList.toggle('tone-waiting', state === 'En espera');
    status.textContent = !begun ? 'Lista para comenzar · dura ' + durationText[speed.value] :
      (playing ? state : finished ? state : timer === undefined ? 'En pausa' : 'Avanzando') +
      ' · ' + index + ' de ' + timeline.length + ' pasos';
  }

  function updateTotal(metric, count) {
    if (metric.count === count) return;
    cancelAnimationFrame(metric.frame);
    const previous = Number(metric.node.textContent);
    metric.count = count;
    if (motion.matches || !count) {
      metric.node.textContent = count;
      return;
    }
    const started = performance.now();
    const tick = now => {
      const fraction = Math.min(1, (now - started) / 300);
      metric.node.textContent = Math.round(previous + (count - previous) * fraction);
      if (fraction < 1) metric.frame = requestAnimationFrame(tick);
    };
    metric.frame = requestAnimationFrame(tick);
  }

  function drawMap(event) {
    if (!map) return;
    if (event.point) {
      const isRoad = event.type === 'Aviso de camino';
      const isOrder = event.type.startsWith('Pedido');
      const markerIcon = leaflet.divIcon({
        className: 'activity-marker ' + (isRoad ? 'marker-road' : isOrder ? 'marker-order' : 'marker-trip'),
        html: isRoad ? '!' : isOrder ? '▣' : '↗',
        iconSize: [30, 30],
      });
      leaflet.marker(points[event.point], {icon: markerIcon, title: event.type, alt: event.type})
        .bindPopup(element('span', 'DEMOSTRACIÓN · ' + event.type + ' · Ubicación aproximada')).addTo(layers);
    }
    if (event.route) {
      const currentRevision = revision;
      const variant = event.type === 'Viaje publicado' ? 'base' : 'extra';
      capture.then(sample => {
        // Una descarga demorada no puede restaurar rutas de una corrida reiniciada.
        const geometry = sample?.scenarios?.door?.[variant]?.geometry;
        if (currentRevision !== revision || !geometry) return;
        if (route) layers.removeLayer(route);
        route = leaflet.geoJSON(geometry, {
          style: {className: 'activity-route', color: 'var(--route-green)', weight: 5, dashArray: '10 8'},
        }).bindPopup('DEMOSTRACIÓN · Recorrido capturado').addTo(layers);
        map.fitBounds(route.getBounds(), {padding: [14, 14], animate: !motion.matches});
      });
    }
  }

  function advance(event, person) {
    const simulatedMinutes = 9 * 60 + index * 3;
    const clock = [Math.floor(simulatedMinutes / 60), simulatedMinutes % 60].map(n => String(n).padStart(2, '0')).join(':');
    index++;
    lastPerson = person;
    const {latest, reply, typing} = people.get(person);
    typing.hidden = true;
    if (event.name === 'Asistente') {
      reply.hidden = false;
      reply.textContent = 'Asistente · ' + event.text;
    } else {
      latest.textContent = event.text;
      reply.hidden = true;
    }

    const item = element('li', '', 'feed-entry');
    const heading = element('div', '', 'activity-entry-head');
    const timestamp = element('time', clock);
    timestamp.dateTime = clock;
    heading.append(element('span', event.type ?? 'Mensaje', 'home-badge ' + (eventTone[event.type] ?? '')), timestamp);
    item.append(heading, element('span', 'Demostración', 'home-badge'));
    if (event.type === 'Coincidencia') {
      item.classList.add('activity-proposal');
      item.append(element('strong', 'Propuesta de cooperación'));
    }
    item.append(element('p', event.name + ' · ' + event.text));
    empty.hidden = true;
    activity.prepend(item);
    const metric = totals.get(event.type);
    if (metric) updateTotal(metric, metric.count + 1);
    drawMap(event);
    if (index === timeline.length) stop();
    else if (playing) scheduleStep(true);
    else refresh();
  }

  function scheduleStep(automatic) {
    begun = true;
    const event = timeline[index];
    const person = event.name === 'Asistente' ? lastPerson : event.name.split(' · ')[0];
    const {typing} = people.get(person);
    const typingMs = motion.matches ? 0 : 350;
    // La escritura usa los últimos 350 ms de cada paso, dentro del ritmo elegido.
    const delay = automatic ? intervals[speed.value] + (event.type ? 300 : 0) : typingMs;
    function commit() {
      timer = undefined;
      advance(event, person);
    }
    if (typingMs) {
      timer = setTimeout(() => {
        typing.textContent = (event.name === 'Asistente' ? 'Asistente ' : '') + 'escribiendo…';
        typing.hidden = false;
        timer = setTimeout(commit, typingMs);
      }, delay - typingMs);
    } else if (delay) {
      timer = setTimeout(commit, delay);
    } else {
      commit();
    }
    refresh();
  }

  function play() {
    playing = true;
    scheduleStep(true);
  }

  function stop() {
    playing = false;
    clearTimeout(timer);
    timer = undefined;
    for (const {typing} of people.values()) typing.hidden = true;
    refresh();
  }

  function reset() {
    index = 0;
    revision++;
    begun = false;
    lastPerson = undefined;
    stop();
    activity.replaceChildren();
    empty.hidden = false;
    for (const {latest, reply, typing} of people.values()) {
      latest.textContent = 'Todavía sin mensajes.';
      reply.textContent = typing.textContent = '';
      reply.hidden = true;
    }
    for (const metric of totals.values()) updateTotal(metric, 0);
    layers?.clearLayers();
    route = undefined;
    map?.setView(points.town, 11, {animate: false});
  }

  refresh();
}
