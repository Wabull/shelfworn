// Every text the page shows, in each language. What is printed on the discs is each album's own.

import { VIEWS } from './views/index.js'

/** @typedef {'en' | 'es'} Language */

const en = {
  about: 'A physical media launcher',
  collection: 'CD collection. Press ? for the keys',
  views: 'Views',
  skewed: 'Cascade',
  wave: 'Wave',
  shelf: 'Shelf',
  arc: 'Arc',
  crate: 'Crate',
  floor: 'Floor',
  artist: 'Artist',
  album: 'Album',
  year: 'Year',
  no_year: 'No year',
  back: 'Back',
  play: 'Play',
  pause: 'Pause',

  help: 'Keys',
  help_browse: 'Browse discs',
  help_ends: 'First or last disc',
  help_enter: 'Bring closer, then open',
  help_escape: 'Back',
  help_space: 'Play or pause',
  help_skip: 'Next or previous track',
  help_volume: 'Volume',
  help_mute: 'Mute',
  help_seek: 'Lid open: back or forward 5 s',
  help_tracks: 'Lid open: choose a track, Enter plays it',
  help_turn: 'Turn the case',
  help_views: 'Views',
  help_order: 'Order: artist, album or year',
  help_groups: 'Previous or next letter, or years',
  help_guides: 'Show or hide letters and years; a click goes there',
  help_zoom: 'Zoom in or out',
  help_move: 'Zoomed in: move the picture, as with Ctrl and drag',
  help_reset: 'Normal size',
  help_locate: 'Go to the disc that is playing',
  help_full: 'Full screen',
  help_help: 'Show or hide this',
  language: 'Language',

  file_gone: 'the file is no longer there',
  cloud_only: 'it is only in the cloud; in OneDrive, mark it “Always keep on this device”',
  not_flac: 'it is not a FLAC',
  empty_file: 'the file is empty',
  unreadable: 'the file could not be read',
  no_tracks: 'This disc’s tracks could not be found',
  no_seek: 'Moving inside a track is not possible while AIMP makes the sound',
  bside_closed: 'B-Side does not answer: open Orca',
  failed: 'It did not work',
  no_library: 'B-Side’s library could not be read.'
}

/** @type {Record<keyof typeof en, string>} */
const es = {
  about: 'Un lanzador de medios físicos',
  collection: 'Colección de CDs. Con ? se ven las teclas',
  views: 'Vistas',
  skewed: 'Cascada',
  wave: 'Ola',
  shelf: 'Estante',
  arc: 'Arco',
  crate: 'Batea',
  floor: 'Piso',
  artist: 'Artista',
  album: 'Álbum',
  year: 'Año',
  no_year: 'Sin año',
  back: 'Volver',
  play: 'Reproducir',
  pause: 'Pausar',

  help: 'Teclas',
  help_browse: 'Recorrer los discos',
  help_ends: 'Primer disco o último',
  help_enter: 'Acercar, y después abrir',
  help_escape: 'Volver',
  help_space: 'Reproducir o pausar',
  help_skip: 'Tema siguiente o anterior',
  help_volume: 'Volumen',
  help_mute: 'Silenciar',
  help_seek: 'Con la tapa abierta: 5 s atrás o adelante',
  help_tracks: 'Con la tapa abierta: elegir un tema, Enter lo pone',
  help_turn: 'Girar la caja',
  help_views: 'Vistas',
  help_order: 'Orden: artista, álbum o año',
  help_groups: 'Letra o años anteriores, o siguientes',
  help_guides: 'Mostrar u ocultar letras y años; un clic lleva ahí',
  help_zoom: 'Acercar o alejar la imagen',
  help_move: 'Con zoom: mover la imagen, como con Ctrl y arrastrar',
  help_reset: 'Tamaño normal',
  help_locate: 'Ir al disco que suena',
  help_full: 'Pantalla completa',
  help_help: 'Mostrar u ocultar esto',
  language: 'Idioma',

  file_gone: 'el archivo ya no está',
  cloud_only: 'está solo en la nube; en OneDrive, marcalo como «Mantener siempre en este dispositivo»',
  not_flac: 'no es un FLAC',
  empty_file: 'el archivo está vacío',
  unreadable: 'no se pudo leer el archivo',
  no_tracks: 'No se encontraron los temas de este disco',
  no_seek: 'No se puede avanzar dentro de un tema mientras suena en AIMP',
  bside_closed: 'B-Side no responde: abrí Orca',
  failed: 'No se pudo',
  no_library: 'No se pudo leer la biblioteca de B-Side.'
}

/** @type {Record<Language, typeof en>} */
export const WORDS = { en, es }
/** Each language's name, in itself. @type {Record<Language, string>} */
export const LANGUAGES = { en: 'English', es: 'Español' }

/** The language for someone whose browser asks for `wanted`. @param {string | null | undefined} wanted @returns {Language} */
export const languageFor = (wanted) => (/^es\b/i.test(wanted ?? '') ? 'es' : 'en')

/** A decade's name, from its first year. @param {Language} language @param {number} year */
export const decadeIn = (language, year) => (language === 'en' ? `${year}s` : `Años ${year < 2000 ? year % 100 || year : year}`)

/** The keys, as the help shows them. The same in every language. @type {[string[], keyof typeof en][]} */
export const KEYS = [
  [['←', '→'], 'help_browse'],
  [['Home', 'End'], 'help_ends'],
  [['Enter'], 'help_enter'],
  [['Esc'], 'help_escape'],
  [['Space'], 'help_space'],
  [['N', 'P'], 'help_skip'],
  [['↑', '↓'], 'help_volume'],
  [['M'], 'help_mute'],
  [['←', '→'], 'help_seek'],
  [['Tab'], 'help_tracks'],
  [['Shift ← → ↑ ↓'], 'help_turn'],
  [VIEWS.map((_, i) => String(i + 1)), 'help_views'],
  [['S'], 'help_order'],
  [['PgUp', 'PgDn'], 'help_groups'],
  [['H'], 'help_guides'],
  [['+', '−'], 'help_zoom'],
  [['Ctrl ← → ↑ ↓'], 'help_move'],
  [['0'], 'help_reset'],
  [['L'], 'help_locate'],
  [['F'], 'help_full'],
  [['?'], 'help_help']
]
