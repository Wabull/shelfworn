// The page's end of the messages with the Android half: docs/android.md says what each is.

/** @typedef {import('./bridge.js').Told} Told */
/** @type {Map<number, { done: (ok: any) => void, failed: (error: Error) => void }>} */
const waiting = new Map()
/** @type {Set<(told: Told) => void>} */
const listeners = new Set()
let last = 0

/**
 * Asks the Android half for something, and gives what it answers.
 * @template {import('./bridge.js').Order} K @param {K} order @param {import('./bridge.js').Orders[K][0]} [how] @returns {Promise<import('./bridge.js').Orders[K][1]>}
 */
export function tell(order, how) {
  const id = ++last
  return new Promise((done, failed) => {
    waiting.set(id, { done, failed })
    android.postMessage(JSON.stringify({ ...how, id, do: order }))
  })
}
/** What it says without being asked. @param {(told: Told) => void} listener */
export const listen = (listener) => void listeners.add(listener)

android.onmessage = ({ data }) => {
  const said = JSON.parse(data)
  if ('event' in said) return listeners.forEach((listener) => listener(said))
  const { done, failed } = waiting.get(said.id) ?? {}
  waiting.delete(said.id)
  if ('error' in said) failed?.(new Error(said.error))
  else done?.(said.ok)
}
