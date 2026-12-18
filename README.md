# CDs 3D

Una colección de discos como cajas de CD transparentes en 3D: se recorre, se elige un disco, se gira la caja, se abre la tapa y se lo reproduce. Es una página local para una sola PC. Lee la biblioteca que ya armó [B-Side](https://github.com/icaceresc/b-side) y le pide a B-Side que reproduzca. No modifica, mueve ni descarga música.

## Abrirla

Hace falta Windows, Node 24, Chrome o Edge, y la carpeta de B-Side al lado de esta (o `BSIDE_DIR` con su ruta).

```
npm install
npm run shortcut
```

El segundo comando crea `CDs 3D.lnk` en esta carpeta: un clic abre la ventana, y al cerrarla se apaga todo. `npm start` hace lo mismo desde una consola.

| Para | Mouse | Teclado |
| --- | --- | --- |
| Cambiar de vista | botones de abajo | `1` a `4` |
| Recorrer | arrastrar o rueda | flechas |
| Elegir un disco | clic | `Enter` |
| Girar la caja | arrastrar | flechas |
| Abrir y cerrar la tapa | clic en la caja | `Enter` |
| Reproducir o pausar | botón, con la tapa abierta | espacio |
| Volver | botón | `Escape` |
| Pantalla completa | | `f` |

Muestra 20 discos. Con `?n=all` en la dirección, todos.

## Cómo está hecha

- `blender/case.py` modela la caja y el disco por código y escribe `public/models/case.glb` (`npm run model`, con Blender).
- `src/layouts.js` dice dónde va cada caja en cada vista y en el camino entre dos.
- `src/shaders.js` tiene los materiales: plástico que deforma lo que hay detrás, dorso con difracción, papel.
- `src/stage.js` dibuja las cajas de la más lejana a la más cercana, para que cada una se vea a través de la siguiente.
- `src/art.js` dibuja el disco y el lomo gastado a partir de la carátula.
- `server/` sirve la página en 127.0.0.1 y le pasa a B-Side solo tres pedidos: qué suena, reproducir un disco y pausar o seguir.

`npm run check` corre tipos, estilo y tests. `node tools/try.mjs --gpu` usa la página con mouse y teclado en un navegador oculto y un B-Side simulado. `node tools/measure.mjs` mide el costo en la placa. Las capturas quedan en `shots/` y `stages/`, que git ignora porque muestran carátulas.

## Librerías y recursos

| Qué | Licencia | Para qué |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) | MIT | WebGL, lo único que usa la página |
| [puppeteer-core](https://github.com/puppeteer/puppeteer) | Apache-2.0 | herramientas de captura y medición |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0 | revisar tipos |
| [ESLint](https://github.com/eslint/eslint), globals, @types | MIT | revisar estilo |
| [Blender](https://www.blender.org) | GPL (el programa, no lo que produce) | generar el modelo |

El modelo, los materiales, las luces y las texturas de desgaste son propios y se generan por código. Las letras de los lomos son fuentes que ya trae Windows y no se distribuyen. La idea y la composición siguen un video de [yi.xiang](https://x.com/yixiang6688/status/2127591909258584370); no se usó ninguna imagen ni archivo suyo.
