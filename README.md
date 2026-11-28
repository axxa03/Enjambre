# Enjambre
Aleph HACKATLON

El código de Camino Rural está en [`camino-rural/`](camino-rural/README.md).
La versión funcional está en `camino-rural/VERSION` y su historial en
`camino-rural/CHANGELOG.json`. Las entregas se identifican con tags `v<version>`.

## Ejecutar Camino Rural en tu computadora

Necesitás Node.js 22.13 o posterior. Comprobá tu versión con `node --version`.

En GitHub, elegí **Code → Download ZIP**, descomprimí el archivo y abrí una
terminal en la carpeta extraída que contiene este README. Si querés probar una
versión publicada específica, seleccioná su tag `v<version>` antes de descargar.
También podés obtener el código con Git:

```bash
git clone https://github.com/axxa03/Enjambre.git
cd Enjambre
```

Desde esa carpeta, tanto si descargaste el ZIP como si clonaste el repositorio:

```bash
cd camino-rural
node scripts/demo-local.mjs
```

Abrí [la demo local](http://127.0.0.1:4187) en el navegador. El comando construye
la aplicación y arranca el servidor. Para la demo base no necesitás ejecutar
`npm install` ni configurar una base de datos. Dejá la terminal abierta mientras
la usás y presioná `Ctrl+C` para detenerla. Si el puerto 4187 está ocupado, configurá
`CAMINO_DEMO_PORT` antes de arrancar y abrí la dirección que muestra la terminal.

### Caminos y alertas comunitarias

Abrí [Caminos y alertas](http://127.0.0.1:4187/caminos) desde el menú de Enjambre. El chat de caminos y la publicación por texto funcionan sin credenciales de Groq. Para recorrer el flujo con datos ficticios, elegí **Simulación de Armstrong**, cargá el ejemplo en el asistente y confirmá la ficha. Desde el detalle podés simular una corroboración, ver un viaje afectado en la bandeja y resolver el aviso.

El chat principal abre el reporte de caminos con tu mensaje inicial y muestra alertas relevantes junto a tus operaciones. La sección **Demostración en Armstrong** reproduce un escenario ficticio en el navegador sin requerir credenciales.

### Referencias de combustible

En **Administración → Configuración logística y tarifaria**, la lista opcional `regionalFuelReferences` permite cargar precios por zona y fecha de vigencia. Cada entrada incluye `region`, `fuel` (una clave de `fuelPrices`), `price` en pesos por litro, `source`, `date` (AAAA-MM-DD) y `bounds` (sur, oeste, norte y este en grados decimales).

Si el origen del viaje está dentro de varias zonas, se aplica la referencia vigente más reciente a la fecha argentina de salida. A igual fecha, se aplica la primera entrada de la lista. Si faltan datos del viaje o no hay una referencia aplicable, se usa el precio general del combustible. Las referencias se cargan manualmente desde una sesión administrativa.

El [panel de alertas](http://127.0.0.1:4187/admin/caminos) requiere que el operador configure `LOGISTICS_ADMIN_TOKEN` en el entorno del servidor. El [simulador económico interno](http://127.0.0.1:4187/admin) usa la misma clave. El mapa usa Leaflet y OpenStreetMap. Buscar direcciones o verificar la geometría de rutas requiere acceso al proveedor externo. El audio requiere Groq.

### Probar el chat y el dictado

Las ofertas pueden usar auto, chata o camión sin registrar un vehículo.
El cálculo reutiliza el consumo parametrizado por tipo y toma el peso y el
volumen disponibles que el conductor declara para ese viaje.

Para usar Groq, configurá `GROQ_API_KEY` en la misma terminal antes de arrancar
el servidor. Si ya lo arrancaste, detenelo y volvé a ejecutar el comando.

En PowerShell:

```powershell
$env:GROQ_API_KEY = 'tu-clave-de-Groq'
node scripts/demo-local.mjs
```

En Bash o Zsh:

```bash
export GROQ_API_KEY='tu-clave-de-Groq'
node scripts/demo-local.mjs
```

El mapa y el cálculo de rutas usan servicios de Internet. El dictado también
requiere permiso de micrófono en el navegador. La demo guarda sus datos en SQLite
dentro de `camino-rural/.sites-runtime/`. Consultá el [README del producto](camino-rural/README.md)
para más detalles sobre la configuración.
