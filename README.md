# Shelfworn

*A physical media launcher.* Un lanzador de medios físicos.

Una colección de discos como cajas de CD transparentes en 3D: se recorre, se elige un disco, se gira la caja, se abre la tapa y se lo reproduce. Es una página local para una sola PC. Lee las carpetas de música que se le digan y la reproduce ella misma. No modifica, mueve ni descarga archivos.

## Abrirla

Hace falta Windows, Node 24, y Chrome o Edge.

```
npm install
npm run shortcut
```

El segundo comando crea `CDs 3D.lnk` en esta carpeta: un clic abre la ventana, y al cerrarla se apaga todo. `npm start` hace lo mismo desde una consola.

Los controles aparecen al mover el mouse, con un toque en el fondo o con una tecla, y se van solos. El globito de las tres rayas, arriba a la derecha, abre el menú.

| Para | Mouse | Teclado |
| --- | --- | --- |
| Cambiar de vista | botones de abajo | `1` a `6` |
| Recorrer los discos | arrastrar o rueda | `←` `→` |
| Primer disco o último | menú | `Inicio` `Fin` |
| Elegir un disco | clic | `Enter` |
| Girar la caja | arrastrar | `Shift` y las flechas |
| Abrir y cerrar la tapa | clic en la caja o en la tapa | `Enter` |
| Elegir un tema | clic en su nombre, dentro de la tapa; sigue de ahí al final | `Tab` y `Enter`, con la tapa abierta |
| Reproducir o pausar | clic en el disco, con la tapa abierta | `Space` |
| Moverse dentro del tema | la barra del menú | de a 5 s: `←` `→`, con la tapa abierta |
| Tema siguiente o anterior | menú | `N` y `P`, o las teclas multimedia |
| Volumen, silenciar | menú, o rueda con la tapa abierta | `↑` `↓`, `M` |
| Acercar la imagen, volver a su tamaño | menú, `Ctrl` y rueda, o pellizco | `+` `-`, `0` o `Esc` |
| Mover la imagen acercada | `Ctrl` y arrastrar, el botón del medio o dos dedos; en las vistas, también arrastrar | `Ctrl` y las flechas |
| Cambiar el orden: artista, álbum o año | menú, o clic en la vista que ya está activa | `S` |
| Mostrar u ocultar letras y años | menú | `H` |
| Ir a otra letra u otros años | clic en la letra o en el año | `Re Pág` `Av Pág` |
| Ir al disco que suena | menú, o doble clic en el fondo | `L` |
| Volver | botón | `Esc` |
| Pantalla completa | menú | `F` |
| Ver las teclas y elegir idioma | menú | `?` |

Los botones y el puntero se esconden solos cuando la mano se queda quieta. Muestra toda la colección. Con `?n=20` en la dirección, veinte discos de artistas distintos.

## La música

La primera vez busca en la carpeta Música de Windows y en las que tengan nombre de música en la raíz de cada disco, y muestra cuántos discos encontró en cada una. Se confirma, se elige otra o se escribe dónde está (también una carpeta de red). Después se cambian desde la ayuda (`?`), en «Carpetas de música…». Si en la PC ya estaba B-Side, toma sus carpetas.

Las etiquetas de cada archivo dicen qué disco es. Donde faltan, lo dicen las carpetas: `Artista/Álbum`, `Artista/1999 - Álbum`, `Artista - Álbum`, y `CD1` y `CD2` como un solo disco. La carátula es la imagen llamada `cover`, `folder`, `front` o `album`; si no, la que está dentro de la música; si no, otra imagen de la carpeta.

Lo que leyó queda en `%LOCALAPPDATA%\Shelfworn`: la próxima vez abre con eso y solo lee lo que cambió. Un disco externo o una carpeta de red sin conectar no borra nada: sus discos siguen ahí y dicen por qué no suenan. Los archivos que están solo en la nube no se abren nunca.

| Formato | Se ve | Suena |
| --- | --- | --- |
| FLAC (hasta 24 bits y 192 kHz), WAV, AIFF | sí | sí, sin cortes entre temas |
| MP3, M4A/AAC, Ogg Vorbis, Opus | sí | sí, sin cortes si el archivo dice cuánto le agregó el codificador |
| Un disco entero en un archivo con su CUE | sí, con sus temas | sí, si el formato suena |
| Apple Lossless (ALAC, en .m4a) | sí | sí, sin pérdida |
| DSD (DSF y DFF), APE, WavPack, TAK, TTA, WMA, Musepack | sí | todavía no: el tema se ve tachado en la lista y al abrir la caja dice por qué |
| Un archivo dañado, vacío o protegido | sí, por su nombre | no: igual que arriba |

## Sonido

La página lee los archivos del disco, los decodifica y los pasa como una sola cinta: los temas que van pegados suenan sin corte. Un tema que falta o que está solo en la nube se nombra en pantalla y se saltea.

Para que suene por AIMP, a través de B-Side, crear `config.json` en esta carpeta con `{ "output": "aimp" }`.

## Desde el celular

La PC puede dejar que un celular vea la colección y la escuche desde afuera. Viene apagado. Se prende en `config.json` con el nombre exacto por el que va a entrar, en minúsculas:

```
{ "outside": "la-pc.ejemplo.ts.net" }
```

El servidor sigue en 127.0.0.1. Hace falta algo que traiga el celular hasta acá por HTTPS y conserve ese nombre, como `tailscale serve` hacia el puerto 47800. `npm run serve` lo deja andando sin ventana en la PC.

Desde afuera solo se mira y se escucha: las órdenes a AIMP, la placa de la PC y el apagado quedan cerrados. Las carátulas llegan en chico y quedan guardadas en el navegador; la música llega de a partes, medio minuto por delante, y si se corta la conexión espera en lugar de saltear temas. El plástico se dibuja más simple, sin deformar lo que tiene detrás: es el modo que en la PC se prueba con `?light`.

## Cómo está hecha

- `blender/case.py` modela la caja y el disco por código y escribe `public/models/case.glb` (`npm run model`, con Blender).
- `src/views/` tiene una vista por archivo, y `index.js` las ordena. Para sacar una: su archivo, su línea en `index.js` y su nombre en `src/words.js`.
- `src/layouts.js` lleva las cajas de una vista a otra.
- `src/shaders.js` tiene los materiales: plástico que deforma lo que hay detrás, dorso con difracción, papel.
- `src/stage.js` dibuja las cajas de la más lejana a la más cercana, para que cada una se vea a través de la siguiente. Las que no se tocan comparten una copia de lo que tienen detrás (`src/layers.js`).
- `src/quality.js` elige la nitidez. La imagen en 3D se dibuja como mucho con los píxeles de 1920x1080; en una pantalla más grande, `STRETCH`, en `src/shaders.js`, la estira siguiendo los bordes.
- `src/waking.js` aliviana las primeras imágenes de un movimiento, mientras la placa sale del reposo.
- `src/glass.js` es el vidrio de los controles. Es un vidrio ahumado que solo oscurece lo que queda adentro de su forma; las letras llevan una sombra fina, así se leen sobre cualquier tapa sin oscurecer más el vidrio. Los discos no cambian nunca.
- `src/art.js` dibuja el disco y el lomo gastado a partir de la carátula.
- `src/words.js` tiene todos los textos de la página, en inglés y en español, y la lista de teclas.
- `src/tracklist.js` reparte los temas en el interior de la tapa.
- `src/players/` tiene las dos salidas de sonido, la página y AIMP, con la misma interfaz. `src/sounds/` sabe abrir cada formato.
- `server/library/` lee las carpetas, arma los discos y guarda el índice.
- `server/` sirve la página y los temas de la colección en 127.0.0.1, solo para leer.

`npm run check` corre tipos, estilo y tests. `node tools/try.mjs --gpu` usa la página con mouse y teclado en un navegador oculto y un B-Side simulado. `node tools/keys.mjs --gpu` hace todo el recorrido sin mouse. `node tools/languages.mjs --gpu` comprueba que ningún texto quede en el otro idioma. `node tools/guides.mjs --gpu` comprueba que las letras y los años sigan la dirección de su caja. `node tools/turn.mjs --gpu` comprueba hacia dónde gira el disco. `node tools/listen.mjs` compara, sin que suene, lo que sale del reproductor con el original, y `node tools/formats.mjs` hace lo mismo con cada formato (los dos usan ffmpeg). `node tools/first.mjs --gpu` la abre por primera vez con música inventada y prueba todo lo que puede andar mal con una carpeta. `node tools/sizes.mjs` inventa colecciones de hasta 3000 discos y mide cuánto tarda en leerlas y en abrir, y cuánta memoria usa. `node tools/same.mjs --gpu` comprueba que redibujar solo el disco que gira da la misma imagen que dibujar todo. `node tools/steady.mjs` comprueba que el dibujo liviano con que empieza un movimiento y el entero con que termina tengan cada cosa en el mismo lugar. `node tools/legible.mjs` comprueba que todo se lea sobre tapas claras, de color y mitad y mitad, y falla si una letra tiene menos de 4,5 a 1 o si los controles cambian algo de la imagen fuera de su forma; con `--moving`, también mientras los discos pasan. `node tools/glass.mjs --gpu` mide cuánto tarda el vidrio de los controles. `node tools/measure.mjs` mide el costo en la placa. `node tools/phone.mjs --gpu` la usa como un celular que entra de afuera, con el dedo y sin que suene, y cuenta cuánto baja. `node tools/smooth.mjs` usa la página con apuro en 4K (zoom rápido, cambios de vista seguidos, abrir una caja, recorrer) y falla si la placa, el procesador o un cuadro se pasan de su tiempo; con `--why` dice qué hacía la página en cada cuadro tarde, y con `--shared` lo hace con otro programa dibujando en la misma placa. La escena `rest floor` empieza a moverse después de un descanso, con la placa dormida. `node tools/perf.mjs --paced` mide la fluidez en 1080p y en 4K, y `node tools/tv.mjs` va y vuelve de 4K con distinta memoria libre en la placa. Las capturas quedan en `shots/` y `stages/`, que git ignora porque muestran carátulas.

## Licencia

Shelfworn es software libre, bajo la [GPL, versión 3 o posterior](LICENSE) (`GPL-3.0-or-later`).

## Librerías y recursos

| Qué | Licencia | Para qué |
| --- | --- | --- |
| [three.js](https://github.com/mrdoob/three.js) | MIT | WebGL, lo único que usa la página |
| [FidelityFX Super Resolution 1](https://github.com/GPUOpen-Effects/FidelityFX-FSR), su idea para estirar | [MIT](licenses/fsr1.txt) | la imagen en pantallas de más de 1080p |
| [Schibsted Grotesk](https://github.com/schibsted/schibsted-grotesk), con menos caracteres | [SIL Open Font License 1.1](public/font/OFL.txt) | la letra de la interfaz |
| [B-Side](https://github.com/icacerescai/b-side), su lector de etiquetas y sus reglas para armar los discos | [MIT](server/library/LICENSE) | leer la colección |
| [sharp](https://github.com/lovell/sharp), con [libvips](https://github.com/libvips/libvips) | Apache-2.0, LGPL-3.0-or-later | achicar las carátulas para el celular |
| [puppeteer-core](https://github.com/puppeteer/puppeteer) | Apache-2.0 | herramientas de captura y medición |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0 | revisar tipos |
| [ESLint](https://github.com/eslint/eslint), globals, @types | MIT | revisar estilo |
| [Blender](https://www.blender.org) | GPL (el programa, no lo que produce) | generar el modelo |

El modelo, los materiales, las luces y las texturas de desgaste son propios y se generan por código. Las letras de los lomos son fuentes que ya trae Windows y no se distribuyen. La idea y la composición siguen un video de [yi.xiang](https://x.com/yixiang6688/status/2127591909258584370); no se usó ninguna imagen ni archivo suyo.
