// The way to the library from the page and from its painter, and the library's own end of it. On the PC there is
// a server at the other side of /api/; here a worker is, and all of them hear the same channel.

/**
 * @typedef {{ ask: string, url: string, method: string, body: string }} Call `ask`: a name for it, to know its answer by
 * @typedef {{ answer: string, status: number, body: Blob | string }} Reply
 * @typedef {{ ready: true }} Ready the library has just come: whatever was asked before that is asked again
 */
const channel = new BroadcastChannel('api')

/** @type {Map<string, { call: Call, done: (reply: Reply) => void }>} */
const waiting = new Map()
const me = Math.random().toString(36).slice(2)
let last = 0

/** @param {string} url @param {string} method @param {string} body @returns {Promise<Reply>} */
export const ask = (url, method, body) => new Promise((done) => {
  const call = { ask: `${me} ${++last}`, url, method, body }
  waiting.set(call.ask, { call, done })
  channel.postMessage(call)
})
channel.addEventListener('message', (/** @type {MessageEvent<Call | Reply | Ready>} */ { data }) => {
  if ('ready' in data) for (const { call } of waiting.values()) channel.postMessage(call)
  if (!('answer' in data)) return
  waiting.get(data.answer)?.done(data)
  waiting.delete(data.answer)
})

/** For the library: answers whatever is asked. @param {(call: Call) => Promise<{ status?: number, body: Blob | string }>} how */
export function serve(how) {
  /** Being answered now: one can come twice when it was asked just as the library came. @type {Set<string>} */
  const busy = new Set()
  channel.addEventListener('message', async (/** @type {MessageEvent<Call | Reply | Ready>} */ { data }) => {
    if (!('ask' in data) || busy.has(data.ask)) return
    busy.add(data.ask)
    const { status = 200, body } = await how(data).catch((error) => {
      console.error(error)
      return { status: 500, body: '{"error":"failed"}' }
    })
    channel.postMessage({ answer: data.ask, status, body })
    busy.delete(data.ask)
  })
  channel.postMessage({ ready: true })
}
