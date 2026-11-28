const profiles = {
  auto: {label: 'Auto a nafta', fuel: 'nafta súper', price: 2506, consumption: 10, depreciation: 100},
  pickup: {label: 'Chata a nafta', fuel: 'nafta súper', price: 2506, consumption: 9, depreciation: 150},
  truck: {label: 'Camión mediano a gasoil', fuel: 'gasoil común', price: 2449, consumption: 24, depreciation: 300},
};
const surfaces = ['Asfalto', 'Ripio', 'Tierra'];
const money = new Intl.NumberFormat('es-AR', {style: 'currency', currency: 'ARS', maximumFractionDigits: 2});
const number = new Intl.NumberFormat('es-AR', {maximumFractionDigits: 3});
const roundMoney = amount => Math.round(amount * 100) / 100;

export function compareTripCosts({price, consumption, depreciation, soloKm, orderKm, income}) {
  function scenario(km, revenue) {
    const distance = km.reduce((sum, segment) => sum + segment, 0);
    const liters = km.reduce((sum, segment, i) => sum + segment * consumption[i] / 100, 0);
    const fuel = roundMoney(liters * price);
    const wear = roundMoney(distance * depreciation);
    const cost = roundMoney(fuel + wear);
    return {distance, liters, fuel, wear, cost, revenue, balance: roundMoney(revenue - cost)};
  }

  const solo = scenario(soloKm, 0);
  const orders = scenario(orderKm, income);
  // El viaje personal ya estaba previsto. Para la decisión importa cuánto
  // del cobro queda luego de cubrir el costo adicional de hacer los pedidos.
  const extraCost = roundMoney(orders.cost - solo.cost);
  return {solo, orders, extraCost, improvement: roundMoney(income - extraCost)};
}

function element(tag, label) {
  const item = document.createElement(tag);
  if (label !== undefined) item.textContent = label;
  return item;
}

function amountField(parent, name, value, minimum = 0) {
  const label = element('label', name);
  const input = element('input');
  input.type = 'number';
  input.required = true;
  input.step = 'any';
  input.min = minimum;
  input.value = value;
  label.append(input);
  parent.append(label);
  return input;
}

function scenarioFields(parent, title, total, earth, locked) {
  const fields = element('fieldset');
  fields.append(element('legend', title));
  fields.className = 'economics-fields';
  parent.append(fields);
  const distance = amountField(fields, 'Distancia total (km)', total);
  distance.readOnly = locked;
  const gravel = amountField(fields, 'Ripio incluido (km)', 0);
  const dirt = amountField(fields, 'Tierra incluida (km)', earth);
  const asphalt = element('small');
  fields.append(asphalt);

  return {fields, distance, gravel, dirt, asphalt};
}

function distances({distance, gravel, dirt, asphalt}) {
  const paved = distance.valueAsNumber - gravel.valueAsNumber - dirt.valueAsNumber;
  if (paved < -1e-9) throw Error('Ripio y tierra juntos superan la distancia total de un escenario.');
  asphalt.textContent = 'Asfalto estimado · ' + number.format(Math.max(0, paved)) + ' km';
  return [Math.max(0, paved), gravel.valueAsNumber, dirt.valueAsNumber];
}

function comparisonTable(container, {solo, orders}) {
  const table = element('table');
  table.className = 'economics-table';
  table.append(element('caption', 'Costos e ingresos estimados en pesos argentinos'));
  const header = table.createTHead().insertRow();
  for (const title of ['Concepto', 'A · Viaje solo', 'B · Con pedidos']) {
    const cell = element('th', title);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const [label, key, format] of [
    ['Distancia (km)', 'distance', number], ['Combustible (L)', 'liters', number],
    ['Gasto en combustible', 'fuel', money], ['Depreciación', 'wear', money],
    ['Costo total', 'cost', money], ['Ingreso por pedidos', 'revenue', money],
    ['Saldo de todo el viaje', 'balance', money],
  ]) {
    const row = body.insertRow();
    const heading = element('th', label);
    heading.scope = 'row';
    row.append(heading);
    row.insertCell().textContent = format.format(solo[key]);
    row.insertCell().textContent = format.format(orders[key]);
  }
  container.replaceChildren(table);
}

export function renderTripEconomics(parent, context) {
  const live = Boolean(context);
  const form = element('form');
  form.className = 'trip-economics';
  parent.append(form);
  form.addEventListener('submit', event => event.preventDefault());

  const vehicle = element('select');
  if (live) {
    form.append(element('p', 'Vehículo del viaje · ' + context.vehicle.label));
  } else {
    const label = element('label', 'Vehículo de ejemplo');
    for (const [value, profile] of Object.entries(profiles)) {
      const option = element('option', profile.label);
      option.value = value;
      vehicle.append(option);
    }
    label.append(vehicle);
    form.append(label);
  }

  const settings = element('details');
  settings.open = true;
  settings.append(element('summary', 'Combustible, consumo y depreciación'));
  const fields = element('div');
  fields.className = 'economics-fields';
  const price = amountField(fields, 'Combustible (ARS/L)', '', 0.01);
  const consumption = surfaces.map(surface => amountField(fields, surface + ' (L/100 km)', '', 0.01));
  const depreciation = amountField(fields, 'Depreciación (ARS/km)', '');
  const source = element('small');
  settings.append(fields, source, element('p', 'Para estimar la depreciación por km, dividí la pérdida de valor esperada del vehículo por los km que pensás recorrer en ese período.'));
  form.append(settings);

  const routes = element('div');
  routes.className = 'economics-scenarios';
  form.append(routes);
  const solo = scenarioFields(routes, 'A · Viaje solo', context?.originalKm ?? 30, 0, live);
  const orders = scenarioFields(routes, 'B · Con pedidos', context?.modifiedKm ?? 40, live ? 0 : 10, live);
  const income = amountField(orders.fields, live ? 'Ingreso proyectado (ARS)' : 'Cobro total por pedidos (ARS)', context?.income ?? 12000);
  income.readOnly = live;
  form.append(element('small', 'Cargá los km de ripio y tierra de cada recorrido. El resto se estima como asfalto. El saldo contempla combustible y depreciación.'));

  const summary = element('p');
  summary.className = 'economics-result notice';
  summary.setAttribute('role', 'status');
  const results = element('div');
  results.className = 'economics-results';
  form.append(summary, results);

  function update() {
    try {
      if ([...form.querySelectorAll('input')].some(input => !input.validity.valid || !Number.isFinite(input.valueAsNumber))) {
        throw Error('Completá los importes y distancias con valores válidos. El precio y los consumos deben ser positivos.');
      }
      const comparison = compareTripCosts({
        price: price.valueAsNumber, consumption: consumption.map(input => input.valueAsNumber),
        depreciation: depreciation.valueAsNumber, soloKm: distances(solo), orderKm: distances(orders), income: income.valueAsNumber,
      });
      const {improvement, extraCost} = comparison;
      summary.dataset.state = improvement > 0 ? 'success' : improvement < 0 ? 'warning' : 'neutral';
      summary.textContent = (improvement === 0 ? 'El saldo queda igual con los pedidos'
        : 'Al sumar los pedidos te quedan ' + money.format(Math.abs(improvement)) + (improvement < 0 ? ' menos' : ' más'))
        + ' · Diferencia de costo ' + money.format(extraCost);
      comparisonTable(results, comparison);
    } catch (error) {
      summary.dataset.state = 'error';
      summary.textContent = error.message;
      results.replaceChildren();
    }
  }

  function loadProfile() {
    const profile = context?.vehicle ?? profiles[vehicle.value];
    price.value = profile.price ?? '';
    depreciation.value = profile.depreciation ?? 0;
    // Los multiplicadores son un punto de partida editable. El plan vial
    // verifica la distancia total, pero no devuelve una clasificación de firme.
    consumption.forEach((input, i) => { input.value = Number((profile.consumption * [1, 1.2, 1.4][i]).toFixed(3)); });
    const ref = profile.reference;
    if (live) {
      source.textContent = (ref
        ? 'Precio inicial de ' + profile.fuel + ' · ' + ref.scope + ' · ' + ref.source + (ref.date ? ' · ' + ref.date : '') + '.'
        : 'Ingresá el precio por litro de ' + profile.fuel + '.')
        + ' La depreciación empieza en $0. Ajustala para incluirla.';
    } else {
      const diesel = profile.fuel === 'gasoil común';
      const link = element('a', diesel ? 'IIEP (UBA-CONICET), principios de noviembre de 2026' : 'Ruta0, Armstrong → Santa Fe, 28/11/2026');
      link.href = diesel ? 'https://economicas.uba.ar/iiep/wp-content/uploads/INFORME-IIEP-NOVIEMBRE-2026.pdf#page=20'
        : 'https://www.ruta0.com/ruta/argentina/armstrong-a-santa-fe/';
      source.replaceChildren('Precio inicial de ' + profile.fuel + ' · ', link, '. Consumos y depreciación editables.');
    }
    update();
  }

  form.addEventListener('input', event => {
    if (event.target !== vehicle) update();
  });
  vehicle.addEventListener('change', loadProfile);
  loadProfile();
}
