// B-Side's DJ (127.0.0.1:47729) refuses any request a web page sends, so the page asks this server
// and this server asks the DJ. Only what the page needs is let through.
const DJ = 'http://127.0.0.1:47729/dj/'

const ACTIONS = new Set(['toggle', 'pause', 'play', 'next', 'previous'])
const isId = (/** @type {unknown} */ v) => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)

/**
 * What the page asked for as a DJ tool and its arguments, or null when it is not allowed.
 * @param {string} name @param {any} input
 */
export function djCall(name, input) {
  if (name === 'now') return { tool: 'now_playing', args: {} }
  if (name === 'play' && isId(input?.albumId)) {
    if (input.trackId === undefined) return { tool: 'play', args: { albumId: input.albumId } }
    return isId(input.trackId) ? { tool: 'play', args: { albumId: input.albumId, trackId: input.trackId } } : null
  }
  if (name === 'control' && ACTIONS.has(input?.action)) return { tool: 'control', args: { action: input.action } }
  if (name === 'volume' && Number.isInteger(input?.level) && input.level >= 0 && input.level <= 100) return { tool: 'set_volume', args: { level: input.level } }
  return null
}

/** @param {{ tool: string, args: object }} call */
export async function askDj(call, fetcher = fetch) {
  let res
  try {
    res = await fetcher(DJ + call.tool, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(call.args), signal: AbortSignal.timeout(15000) })
  } catch {
    return { status: 503, body: { error: { code: 'bside_closed' } } }
  }
  return { status: res.status, body: await res.json().catch(() => ({})) }
}
