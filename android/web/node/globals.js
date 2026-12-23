// What server/library/ takes as given in Node: esbuild puts these where the names are used.
export { Buffer } from 'buffer/index.js'
export const process = { env: /** @type {Record<string, string>} */ ({}), platform: 'android' }

const later = globalThis.setTimeout.bind(globalThis)
/** A wait that can be told not to keep the program open, which here means nothing. */
class Wait {
  /** @param {ReturnType<typeof later>} id */
  constructor(id) {
    this.id = id
  }
  unref() {
    return this
  }
  [Symbol.toPrimitive]() {
    return Number(this.id)
  }
}
export const setTimeout = (/** @type {(...args: any[]) => void} */ then, /** @type {number} */ ms, /** @type {any[]} */ ...args) => new Wait(later(then, ms, ...args))
