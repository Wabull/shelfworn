// The app's texts, and the few the page says about its samples.
import { KEYS as APP_KEYS, WORDS as APP } from '../../../src/words.js'

export { decadeIn, languageFor, LANGUAGES } from '../../../src/words.js'

export const WORDS = {
  en: { ...APP.en, collection: 'A collection of sample CDs. Press ? for the keys', pile: '', silent: 'This sample has no music on it, only its case', unreadable: 'the music did not arrive. Check the connection and try again' },
  es: { ...APP.es, collection: 'Una colección de CDs de muestra. Con ? se ven las teclas', pile: '', silent: 'Esta muestra no tiene música, solo su caja', unreadable: 'la música no llegó. Revisá la conexión y probá de nuevo' }
}
/** Only the three views the page shows. */
export const KEYS = APP_KEYS.map((line) => (line[1] === 'help_views' ? /** @type {typeof line} */ ([['3', '5', '6'], 'help_views']) : line))
