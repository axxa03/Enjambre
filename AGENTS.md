# Publicación y continuidad

El producto vive en `camino-rural/`; ejecutar sus scripts desde esa carpeta.
Leer también `camino-rural/AGENTS.md` antes de modificar el producto.

Publicar en `https://github.com/axxa03/Enjambre.git` cada versión entregada,
con un commit descriptivo y un tag `v<version>` tomado de `camino-rural/VERSION`.
Antes de subir, sincronizar el historial remoto y ejecutar los scripts
`scripts/test-*.mjs` y `node scripts/build-demo.mjs` desde `camino-rural/`.
No publicar secretos, datos locales, dependencias ni archivos generados.
No sobrescribir aportes remotos ni mover tags de versiones ya publicadas.

Agregar comentarios breves de alto valor para lógica no obvia, supuestos,
heurísticas e integraciones; documentar las decisiones generales en el README.
