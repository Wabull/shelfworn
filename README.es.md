<p align="center"><a href="README.md"><img src="docs/readme/flag-gb.svg" height="13" alt=""> English</a> &nbsp;·&nbsp; <img src="docs/readme/flag-py.svg" height="13" alt=""> <b>Español</b></p>

<h1 align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/0-shelfworn-dark.svg"><img src="docs/readme/0-shelfworn-light.svg" width="100%" alt="Shelfworn. Cinco archivos de música se convierten, uno tras otro, en cinco CD en sus cajas."></picture></h1>

<p align="center"><b>Tus archivos de música, de vuelta en sus cajas.</b><br>Shelfworn muestra la música de tu PC como CD en 3D.</p>

<p align="center">Gratis, para Windows. <a href="https://github.com/icacerescai/shelfworn/releases/latest/download/Shelfworn-Setup.exe"><b>Descargalo.</b></a></p>

## 1. Sacá uno

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/1-take-es-dark.svg"><img src="docs/readme/1-take-es-light.svg" width="100%" alt="Las cajas pasan en una pila. Una es elegida: viene cerca, sola, y se gira para ver su lomo."></picture>

Cada álbum es una caja: el arte está impreso en el disco, y el lomo dice el artista y el título. Recorrelas, hacé clic en una y arrastrá para girarla en la mano.

## 2. Abrilo y ponelo

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/2-open-es-dark.svg"><img src="docs/readme/2-open-es-light.svg" width="100%" alt="La caja se abre como un libro: sus seis temas a la izquierda, el disco a la derecha. Un clic en el segundo tema lo enciende y el disco gira. El puntero toma la cuenta del anillo que rodea al disco y adelanta la canción."></picture>

Hacé clic en la caja para abrirla, y en la tapa para cerrarla. Elegí un tema, o hacé clic en el disco. Mientras suena, mové el mouse y aparece un anillo alrededor del disco: arrastrá su cuenta para ir a otro momento del tema.

## 3. Seguí la letra

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/3-lyrics-es-dark.svg"><img src="docs/readme/3-lyrics-es-light.svg" width="100%" alt="Una caja cerrada, con la letra de la canción flotando a su izquierda, sin nada detrás. El verso que se canta está encendido. La caja y la letra giran juntas, como una sola cosa."></picture>

Presioná `L` mientras suena un disco, y la letra aparece junto a su caja cerrada, con el verso que se canta encendido. Arrastrá, y la caja y la letra giran como una sola cosa. Otra vez `L` la oculta. Con la tapa abierta, espera hasta que la cierres.

La letra sale solo de tus propios archivos: escrita dentro de la canción, o en un archivo `.lrc` con el mismo nombre al lado.

## Seis maneras de ver tu estante

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/4-views-es-dark.svg"><img src="docs/readme/4-views-es-light.svg" width="100%" alt="Los mismos discos pasan de una vista a otra: Cascada, Ola, Estante, Arco, Batea y Piso."></picture>

Teclas `1` a `6`, o los botones de abajo. Ordenalos por artista, álbum o año.

## Cómo conseguirlo

Necesitás Windows 10 u 11, de 64 bits. Nada más: ni cuenta ni administrador.

1. [Descargá el instalador](https://github.com/icacerescai/shelfworn/releases/latest/download/Shelfworn-Setup.exe) y abrilo.
2. **El instalador no tiene firma**, porque cuesta dinero todos los años. Por eso Windows dice *«Windows protegió su PC»*. Elegí **Más información** y después **Ejecutar de todas formas**.
3. Se instala solo, deja un ícono en el escritorio y en el menú Inicio, y se abre.
4. Muestra las carpetas donde encontró música. Marcá las tuyas, o elegí otra. También sirve un disco externo o una carpeta de red.

**El código está escrito con IA.** Está todo acá, por si preferís leerlo antes.

Para quitarlo: Configuración de Windows, Aplicaciones, Shelfworn, Desinstalar. Pregunta si también querés borrar lo que sabe de tus discos. Tu música queda como está en los dos casos.

## Tus archivos siguen siendo tuyos

- Nunca cambia, mueve ni renombra tu música.
- No le informa nada a nadie.
- Lo que sabe de tus discos se guarda en `%LOCALAPPDATA%\Shelfworn`. La próxima vez abre enseguida, y lee solo lo que cambió.

**Qué busca en internet.** Si a un disco le faltan los nombres de los temas, el año o la tapa, le pregunta a [MusicBrainz](https://musicbrainz.org) y a [Cover Art Archive](https://coverartarchive.org). Pregunta por un disco a la vez, y solo dice el artista, el título y cuántos temas tiene. Usa la respuesta solo cuando está seguro de qué disco es. Nunca reemplaza lo que tenés, y no lo escribe en tus archivos. Podés apagarlo en *Carpetas de música*.

## Qué reproduce

| Tus archivos | En el estante | Sonido |
| --- | :-: | --- |
| FLAC (hasta 24 bits y 192 kHz), WAV, AIFF | ✓ | ✓ sin pausa entre temas |
| MP3, M4A/AAC, Ogg Vorbis, Opus | ✓ | ✓ sin pausa, si el archivo dice cuánto agregó su codificador |
| Apple Lossless (ALAC, en .m4a) | ✓ | ✓ sin pérdida |
| Un disco entero en un archivo, con su CUE | ✓ con sus temas | ✓ si el formato se reproduce |
| DSD (DSF, DFF), APE, WavPack, TAK, TTA, WMA, Musepack | ✓ | todavía no |
| Un archivo dañado, vacío o protegido | ✓ por su nombre | no |

El tema que no puede sonar aparece tachado, y la caja abierta dice por qué.

<details>
<summary><b>Cómo sabe qué disco es cada uno</b></summary>

<br>

Lo dicen las etiquetas de cada archivo. Donde faltan, lo dicen las carpetas: `Artista/Álbum`, `Artista/1999 - Álbum`, `Artista - Álbum`, y `CD1` y `CD2` como un solo disco.

La tapa es la imagen que se llama `cover`, `folder`, `front` o `album`; si no está, la que viene dentro de la música; y si tampoco, otra imagen de la carpeta.

</details>

## Controles

Los botones aparecen cuando movés el mouse, hacés clic en el fondo o presionás una tecla, y se van solos. El botón de tres líneas, arriba a la derecha, abre el menú. Todo se puede hacer con el mouse o con el teclado.

| Para | Mouse | Teclado |
| --- | --- | --- |
| Recorrer los discos | arrastrar, o la rueda | `←` `→` |
| Sacar uno, y después abrirlo | clic | `Enter` |
| Girar la caja | arrastrar | `Shift` y las flechas |
| Reproducir o pausar | clic en el disco, con la tapa abierta | `Espacio` |
| Mostrar u ocultar la letra, junto a la caja cerrada | menú | `L` |
| Volver | botón | `Esc` |
| Ver todas las teclas | menú | `?` |

<details>
<summary><b>Todos los demás</b></summary>

<br>

**Música**

| Para | Mouse | Teclado |
| --- | --- | --- |
| Elegir un tema | clic en su nombre, dentro de la tapa | `Tab` y `Enter`, con la tapa abierta |
| Tema siguiente o anterior | menú | `.` y `,` o las teclas multimedia |
| Moverse dentro del tema | arrastrar la cuenta del anillo del disco, o la barra del menú | `←` `→`, con la tapa abierta: de a 5 s |
| Volumen | menú, o la rueda con la tapa abierta | `↑` `↓` |
| Silenciar | menú | `M` |
| Recorrer una letra sin tiempos | rueda | `RePág` `AvPág` |

**Discos y vistas**

| Para | Mouse | Teclado |
| --- | --- | --- |
| Cambiar la vista | botones de abajo | `1` a `6` |
| Ordenar por artista, álbum o año | menú, o clic en la vista donde estás | `S` |
| Primer disco o último | menú | `Inicio` `Fin` |
| Otra letra, u otros años | clic en la letra o el año | `RePág` `AvPág` |
| Mostrar u ocultar letras y años | menú | `H` |
| Ir al disco que suena | menú, o doble clic en el fondo | `N` |

**Ventana**

| Para | Mouse | Teclado |
| --- | --- | --- |
| Acercar o alejar | menú, `Ctrl` y la rueda, o pellizcar | `+` `-` |
| Tamaño normal | menú | `0` o `Esc` |
| Mover la imagen, de cerca | `Ctrl` y arrastrar, el botón del medio o dos dedos; en las vistas, también arrastrar | `Ctrl` y las flechas |
| Pantalla completa | menú | `F` |
| Idioma: español o inglés | menú | `?` |

</details>

## Si algo sale mal

- **Un disco externo o de red no está conectado.** Sus CD siguen en el estante y dicen por qué no suenan.
- **La música está solo en la nube.** Esos archivos nunca se abren, porque eso los descargaría.
- **La notebook no tiene placa de video propia.** Recibe un plástico más simple, para que se mueva bien.
- **Cualquier otra cosa:** elegí *Informar un problema* en el menú. Tu navegador abre una página de GitHub con la versión, tu Windows, tu placa de video y cuántos discos tenés ya escritos, para que los leas y los cambies. Si un tema falló, también dice su formato y el motivo. No se manda nada hasta que lo mandes vos.

## Hacia dónde va

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/5-going-es-dark.svg"><img src="docs/readme/5-going-es-light.svg" width="100%" alt="Hoy, CD. Lo próximo: aspectos al estilo de PS1 y PS2, casetes y vinilos. Después: video, libros, cómics y manga, videojuegos y Android."></picture>

Hoy es solo música, solo en CD y solo en Windows. Si te gusta hacia dónde va, [tu apoyo](https://github.com/sponsors/icacerescai) ayuda a que siga avanzando.

## Mirá adentro

En inglés:

- [Abrirlo desde el código y construirlo](docs/building.md), y cómo está hecho
- [Escucharlo desde un teléfono](docs/telephone.md), para quien lo abre desde el código
- [Licencias](docs/licences.md) de las bibliotecas, los sonidos y lo demás

<sub>Shelfworn es software libre bajo la [GPL, versión 3 o posterior](LICENSE). Los discos, los nombres y los versos de los dibujos son inventados. La idea y la composición siguen un video de [yi.xiang](https://x.com/yixiang6688/status/2127591909258584370). PS1 y PS2 pertenecen a su dueño, que no tiene nada que ver con Shelfworn.</sub>

## Guardalo cuando termines

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/readme/6-back-es-dark.svg"><img src="docs/readme/6-back-es-light.svg" width="100%" alt="Un estante de lomos. La caja que suena sobresale un poco de la fila, y vuelve a su lugar cuando la música para."></picture>

<p align="center"><b>O dejalo afuera. Es tu estante.</b></p>
