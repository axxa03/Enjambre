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
la usás y presioná `Ctrl+C` para detenerla.

### Probar el chat y el dictado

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
