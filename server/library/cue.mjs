// CUE sheets: where each track begins when a whole disc is one file. Pure: node --test checks it.

/**
 * @typedef {{ number: number, title: string, performer: string, start: number }} CueTrack `start` in seconds
 * @typedef {{ title: string, performer: string, year: number | null, files: { name: string, tracks: CueTrack[] }[] }} Sheet
 */

/** The text of a file that does not say how it was written. @param {Buffer} b */
export function textOf(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return b.toString('utf16le', 2)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return new TextDecoder('windows-1252').decode(b)
  }
}

/** @param {string} text @returns {Sheet} */
export function parseCue(text) {
  /** @type {Sheet} */
  const sheet = { title: '', performer: '', year: null, files: [] }
  /** @type {CueTrack | null} */
  let track = null
  for (const line of text.split(/\r\n|\r|\n/)) {
    const [, word = '', rest = ''] = /^\s*(\w+)\s+(.*?)\s*$/.exec(line) ?? []
    const value = /^"(.*)"/.exec(rest)?.[1] ?? rest
    const on = track ?? sheet
    if (word === 'TITLE') on.title = value
    else if (word === 'PERFORMER') on.performer = value
    else if (word === 'REM' && !track) sheet.year ??= Number(/^DATE\D*(\d{4})/.exec(rest)?.[1]) || null
    else if (word === 'FILE') {
      sheet.files.push({ name: /^"(.*)"/.exec(rest)?.[1] ?? rest.replace(/\s+\w+$/, ''), tracks: [] })
      track = null
    } else if (word === 'TRACK') track = /AUDIO/i.test(rest) ? { number: parseInt(rest, 10) || 0, title: '', performer: '', start: 0 } : null
    else if (word === 'INDEX' && track) {
      const [, which, m, s, f] = /^(\d+)\s+(\d+):(\d+):(\d+)/.exec(rest) ?? []
      if (Number(which) !== 1) continue
      track.start = Number(m) * 60 + Number(s) + Number(f) / 75
      sheet.files.at(-1)?.tracks.push(track)
    }
  }
  return sheet
}
