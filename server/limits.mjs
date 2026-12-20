// So that nobody, with whatever they ask for, fills this PC's memory.

/** Things done a few at a time: the rest wait for their turn. @param {number} most at once @param {number} line how many may wait */
export function createTurns(most, line) {
  let busy = 0
  /** @type {(() => void)[]} */
  const waiting = []
  return {
    /** Waits for a turn; what it gives says it is over, once. Null when too many wait already. @returns {Promise<(() => void) | null>} */
    async take() {
      if (busy < most) busy++
      else if (waiting.length >= line) return null
      else await new Promise((resolve) => waiting.push(() => resolve(undefined))) // the turn is handed over, still counted
      let over = false
      return () => {
        if (over) return
        over = true
        const next = waiting.shift()
        if (next) next()
        else busy--
      }
    }
  }
}

/**
 * What was made once and may be asked for again, up to so many bytes: what was not used for longest goes first.
 * @param {number} most @param {(made: any) => number} size
 */
export function createKeep(most, size) {
  /** @type {Map<string, { is: Promise<any>, bytes: number }>} */
  const kept = new Map()
  let all = 0
  /** @param {string} key */
  const drop = (key) => {
    all -= kept.get(key)?.bytes ?? 0
    kept.delete(key)
  }
  /** @param {string} key @param {() => Promise<any>} make @returns {Promise<any>} */
  return (key, make) => {
    const was = kept.get(key)
    if (was) {
      kept.delete(key)
      kept.set(key, was)
      return was.is
    }
    const it = { is: make(), bytes: 0 }
    kept.set(key, it)
    it.is.then((made) => {
      if (kept.get(key) !== it) return
      it.bytes = size(made) + 1000 // even what is nothing takes its place
      all += it.bytes
      for (const oldest of kept.keys()) {
        if (all <= most) break
        if (kept.get(oldest)?.bytes) drop(oldest)
      }
    }, () => kept.get(key) === it && kept.delete(key))
    return it.is
  }
}
