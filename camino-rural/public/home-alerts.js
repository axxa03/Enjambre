const feed = document.getElementById('home-alerts');
const dateFormat = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short',
  timeZone: 'America/Argentina/Buenos_Aires',
});
const distanceFormat = new Intl.NumberFormat('es-AR');
const categoryIcon = {camino: '⚠', infraestructura: '▥', circulacion: '↔', clima: '☂', otros: '!'};
const severity = {
  'Camino cortado': ['Cortado', 'closed'],
  'Precaución': ['Con dificultades', 'caution'],
  'Informativo': ['Informativo', 'info'],
};
let notebook;
let loading = false;

function node(tag, label, className) {
  const element = document.createElement(tag);
  if (label) element.textContent = label;
  if (className) element.className = className;
  return element;
}

async function getAlerts(context = false) {
  // Compartimos el perfil con /caminos, incluso al abrirlo dentro del iframe.
  const key = 'camino.notebook';
  notebook ??= localStorage.getItem(key) || crypto.randomUUID();
  localStorage.setItem(key, notebook);
  const response = await fetch('/api/community?scope=real' + (context ? '&mode=context' : ''), {
    headers: {'X-Notebook': notebook},
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Avisos no disponibles');
  const {alerts} = await response.json();
  if (!Array.isArray(alerts)) throw new Error('Respuesta de avisos inválida');
  return alerts;
}

function message(label, action, onClick) {
  const button = node('button', action);
  button.type = 'button';
  button.onclick = onClick;
  feed.replaceChildren(node('p', label), button);
}

function card(alert) {
  const item = node('li', '', 'alert-card feed-entry');
  const title = node('div', '', 'alert-title');
  const icon = node('span', categoryIcon[alert.category] ?? '!', 'home-icon road-icon');
  icon.setAttribute('aria-hidden', 'true');
  const [label, tone] = severity[alert.severity] ?? [alert.severity || 'Aviso', 'info'];
  title.append(icon, node('strong', alert.subtype), node('span', label, 'home-badge tone-' + tone));
  const metadata = [alert.status];
  const observed = new Date(alert.observed ?? alert.createdAt ?? NaN);
  if (Number.isFinite(observed.getTime())) metadata.push(dateFormat.format(observed));
  if (Number.isFinite(alert.distanceKm)) metadata.push('a ' + distanceFormat.format(alert.distanceKm) + ' km de tu recorrido');
  item.append(title, node('p', alert.reference), node('small', metadata.filter(Boolean).join(' · ')));
  return item;
}

let lastResult;
async function refresh() {
  if (loading) return;
  loading = true;
  try {
    let alerts = await getAlerts(true);
    // El tablero general también entrega historial. Mostramos solo avisos vigentes.
    if (!alerts.length) {
      alerts = (await getAlerts()).filter(alert => !['Vencido', 'Solucionado'].includes(alert.status));
    }
    const visible = alerts.slice(0, 5);
    const result = JSON.stringify(visible);
    if (result === lastResult) return;
    lastResult = result;
    if (visible.length) {
      const list = node('ul', '', 'alert-feed');
      list.append(...visible.map(card));
      feed.replaceChildren(list);
    } else {
      message('No hay avisos en tu zona. ¿Viste algo en un camino?', 'Avisar sobre un camino',
        () => document.getElementById('report-road').click());
    }
  } catch {
    lastResult = undefined;
    message('No pudimos cargar los avisos. Probá de nuevo.', 'Reintentar', refresh);
  } finally {
    loading = false;
  }
}

void refresh();
window.setInterval(() => { if (!document.hidden) void refresh(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
