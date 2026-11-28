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

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function mountArmstrongActivity(container, leaflet) {
  const actions = element('div');
  actions.className = 'bar';
  const status = element('p');
  status.setAttribute('role', 'status');
  const indicators = element('dl');
  indicators.className = 'activity-indicators';
  indicators.setAttribute('aria-label', 'Indicadores de la demostración');
  const totals = new Map([
    ['Viaje publicado', 'Viajes publicados'],
    ['Pedido publicado', 'Pedidos publicados'],
    ['Traslado confirmado', 'Traslados confirmados'],
    ['Aviso de camino', 'Avisos de caminos'],
  ].map(([type, label]) => {
    const card = element('div');
    const value = element('dd', '0');
    card.append(element('dt', label), value);
    indicators.append(card);
    return [type, value];
  }));
  const activity = element('ol');
  activity.setAttribute('aria-label', 'Actividad simulada');
  const mapNode = element('div');
  mapNode.className = 'activity-map';
  mapNode.setAttribute('aria-label', 'Mapa de la demostración');
  mapNode.hidden = true;
  const details = element('div');
  details.className = 'activity-details';
  details.append(mapNode, activity);
  container.append(actions, status, indicators, details);
  let index = 0;
  let timer;
  let map, layers, capture;
  let scene=0;

  function button(label, click) {
    const control = element('button', label);
    control.type = 'button';
    control.onclick = click;
    actions.append(control);
    return control;
  }
  const start = button('Iniciar simulación', play);
  start.className = 'primary';
  const pause = button('Pausar', stop);
  const resume = button('Continuar', play);
  const step = button('Avanzar un paso', advance);
  button('Reiniciar escenario', reset);

  function refresh() {
    const running = timer !== undefined;
    start.disabled = running || index > 0;
    pause.disabled = !running;
    resume.disabled = running || index === 0 || index === timeline.length;
    step.disabled = running || index === timeline.length;
    const state = running ? 'En marcha' : index === timeline.length ? 'Finalizada' : index ? 'En pausa' : 'Lista para iniciar';
    status.textContent = 'DEMOSTRACIÓN · ' + state + ' · ' + index + ' de ' + timeline.length + ' pasos';
    // Derivar los totales de los pasos visibles mantiene sincronizados el
    // relato y los indicadores al pausar, avanzar o reiniciar el escenario.
    const completed = timeline.slice(0, index);
    for (const [type, value] of totals) {
      value.textContent = String(completed.filter(event => event.type === type).length);
    }
  }

  function drawMap(event) {
    if (!leaflet || (!event.point && !event.route)) return;
    if (!map) {
      mapNode.hidden = false;
      map = leaflet.map(mapNode).setView(points.town, 11);
      leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '© OpenStreetMap contributors',
      }).addTo(map);
      layers = leaflet.layerGroup().addTo(map);
    }
    if (event.point) {
      leaflet.marker(points[event.point]).bindPopup(element('span', 'DEMOSTRACIÓN · ' +
        event.type + ' · Ubicación aproximada')).addTo(layers);
    }
    if (event.route) {
      const revision = index;
      const currentScene=scene;
      // This is the only app data read. Advancing the story never sends an
      // operation, chat message or notification to the backend.
      capture ??= fetch('/armstrong.json').then(response => response.json()).catch(() => null);
      capture.then(sample => {
        if (currentScene!==scene || revision > index || !sample || !map) return;
        const geometry = sample.scenarios.door[revision === 5 ? 'base' : 'extra'].geometry;
        const route = leaflet.geoJSON(geometry).bindPopup('DEMOSTRACIÓN · Recorrido capturado').addTo(layers);
        map.fitBounds(route.getBounds(), {padding: [14, 14]});
      });
    }
  }

  function advance() {
    const event = timeline[index++];
    const item = element('li');
    item.append(element('strong', event.type ?? event.name), element('p', event.type ? event.name + ' · ' + event.text : event.text));
    activity.prepend(item);
    drawMap(event);
    if (index === timeline.length) stop();
    else refresh();
  }
  function play() {
    timer = setInterval(advance, 4200);
    advance();
  }
  function stop() {
    clearInterval(timer);
    timer = undefined;
    refresh();
  }
  function reset() {
    index = 0;
    scene++;
    stop();
    activity.replaceChildren();
    map?.remove();
    map = undefined;
    mapNode.hidden = true;
  }
  refresh();
}
