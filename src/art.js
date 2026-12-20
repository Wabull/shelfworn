// What a cover does not bring is made from it: the disc's print and the worn paper of the spine.
// Everything is drawn in memory and sent to the graphics card; nothing is saved.
import { MARGIN, PAGE, printedOn, TYPE } from './booklet.js'
import { drawing } from './frame.js'
import { listLayout, PRINT } from './tracklist.js'

/** @typedef {{ id: string, title: string, artist: string, year: number | null, tracks: number, hasCover: boolean }} Album */
/** @typedef {[number, number, number]} Rgb */

/** Repeatable noise for one album, so its scuffs are always the same. @param {string} text */
export function seeded(text) {
  let h = 0x811c9dc5
  for (const c of text) h = Math.imul(h ^ (c.codePointAt(0) ?? 0), 0x01000193) >>> 0
  return () => {
    h = (h + 0x6d2b79f5) | 0
    let t = Math.imul(h ^ (h >>> 15), 1 | h)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const luma = (/** @type {Rgb} */ c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255
const css = (/** @type {Rgb} */ c, a = 1) => `rgba(${c.map(Math.round).join(',')},${a})`
/** @type {(a: Rgb, b: Rgb, t: number) => Rgb} */
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/**
 * The spine's paper and ink, from the cover's pixels: the paper is the cover's most common tone,
 * faded; the ink is its most vivid colour when that reads on the paper, else plain dark or light.
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{ paper: Rgb, ink: Rgb, second: Rgb }}
 */
export function spineColours(data) {
  /** @type {Map<number, [number, number, number, number]>} */
  const bins = new Map()
  for (let i = 0; i < data.length; i += 4) {
    const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5)
    const b = bins.get(key) ?? [0, 0, 0, 0]
    b[0] += data[i]
    b[1] += data[i + 1]
    b[2] += data[i + 2]
    b[3]++
    bins.set(key, b)
  }
  const tones = [...bins.values()].map((b) => ({ c: /** @type {Rgb} */ ([b[0] / b[3], b[1] / b[3], b[2] / b[3]]), n: b[3] })).sort((a, b) => b.n - a.n)
  const common = tones[0].c
  const dark = luma(common) < 0.42
  // Old paper is never pure black nor pure white.
  const paper = dark ? mix(mix(common, [34, 34, 32], 0.6), [60, 58, 54], 0.25) : mix(mix(common, [196, 191, 180], 0.6), [150, 146, 136], 0.15)
  const plain = /** @type {Rgb} */ (dark ? [214, 210, 200] : [52, 50, 48])
  const total = data.length / 4
  const vivid = tones
    .filter((x) => x.n > total * 0.004 && Math.max(...x.c) - Math.min(...x.c) > 90 && Math.abs(luma(x.c) - luma(paper)) > 0.17)
    .sort((a, b) => (Math.max(...b.c) - Math.min(...b.c)) * Math.log(b.n) - (Math.max(...a.c) - Math.min(...a.c)) * Math.log(a.n))[0]
  const ink = vivid ? mix(vivid.c, plain, 0.2) : plain
  return { paper, ink, second: plain }
}

/** @param {number} w @param {number} h */
function canvas(w, h) {
  const c = new OffscreenCanvas(w, h)
  return { c, g: /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true })) }
}

/** @param {CanvasImageSource} cover */
function coverColours(cover) {
  const { g } = canvas(48, 48)
  g.drawImage(cover, 0, 0, 48, 48)
  return spineColours(g.getImageData(0, 0, 48, 48).data)
}

const FACES = [
  '700 {s}px "Arial Narrow", Arial, sans-serif',
  '600 {s}px Georgia, "Yu Mincho", serif',
  '500 {s}px "Consolas", "MS Gothic", monospace',
  '800 {s}px "Segoe UI", "Yu Gothic UI", sans-serif',
  '600 {s}px "Franklin Gothic Medium", "Arial Narrow", sans-serif'
]

/** What chance decides about one album's lettering, always the same. @param {string} id */
function chances(id) {
  const random = seeded(id)
  // Read in this order since the first spine was drawn: another order would reprint every spine.
  return {
    random,
    top: random() < 0.62,
    block: 0.15 + random() * 0.1,
    swatch: [random(), random()],
    face: FACES[Math.floor(random() * FACES.length)],
    artistFirst: random() < 0.7,
    upper: random() < 0.45
  }
}

/** Soft noise between 0 and 1, at any point. @param {() => number} random */
function clouds(random) {
  const coarse = Array.from({ length: 24 * 180 }, random)
  return (/** @type {number} */ u, /** @type {number} */ v) => {
    const i = Math.floor(u)
    const j = Math.floor(v)
    const at = (/** @type {number} */ a, /** @type {number} */ b) => coarse[(b % 180) * 24 + (a % 24)]
    const s = (u - i) ** 2 * (3 - 2 * (u - i))
    const t = (v - j) ** 2 * (3 - 2 * (v - j))
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t
  }
}

/** A cover for an album that has none: its name on a flat tone. @param {Album} album */
export function blankCover(album) {
  const { c, g } = canvas(512, 512)
  const hue = Math.floor(seeded(album.id)() * 360)
  g.fillStyle = `hsl(${hue} 22% 28%)`
  g.fillRect(0, 0, 512, 512)
  g.fillStyle = `hsl(${hue} 30% 82%)`
  g.textAlign = 'center'
  g.font = '700 44px "Segoe UI", sans-serif'
  g.fillText(album.title, 256, 120, 440)
  g.font = '400 30px "Segoe UI", sans-serif'
  g.fillText(album.artist, 256, 420, 440)
  return c
}

/** The square of a cover that covers the whole disc: the largest in the middle of its drawing. @param {CanvasImageSource & { width: number, height: number }} cover */
function onDisc(cover) {
  const { g } = canvas(LOOKED_AT, LOOKED_AT)
  g.drawImage(cover, 0, 0, LOOKED_AT, LOOKED_AT)
  const { left, top, right, bottom } = drawing(g.getImageData(0, 0, LOOKED_AT, LOOKED_AT))
  const [x0, x1, y0, y1] = [left * cover.width, right * cover.width, top * cover.height, bottom * cover.height]
  const side = Math.min(x1 - x0, y1 - y0)
  return { x: (x0 + x1 - side) / 2, y: (y0 + y1 - side) / 2, side }
}
const LOOKED_AT = 400

/**
 * The disc's printed side: the cover, cut to a circle by the mesh, plus the line of tiny print
 * every disc carries round its edge.
 * @param {CanvasImageSource & { width: number, height: number }} cover @param {Album} album @param {number} size
 */
export function discPrint(cover, album, size, times = 1) {
  const { c, g } = canvas(size, size)
  const { x, y, side } = onDisc(cover)
  g.imageSmoothingQuality = 'high'
  g.drawImage(cover, x, y, side, side, 0, 0, size, size)
  const line = `${album.artist} · ${album.title}${album.year ? ` · ${album.year}` : ''} · ${album.tracks} ${album.tracks === 1 ? 'track' : 'tracks'} · Compact Disc Digital Audio`.toUpperCase()
  const r = size * 0.474
  const d = g.getImageData(Math.floor(size * 0.03), Math.floor(size * 0.35), Math.floor(size * 0.05), Math.floor(size * 0.3)).data
  let sum = 0
  for (let i = 0; i < d.length; i += 4) sum += luma([d[i], d[i + 1], d[i + 2]])
  g.fillStyle = sum / (d.length / 4) > 0.5 ? 'rgba(20,20,20,.5)' : 'rgba(255,255,255,.5)'
  g.textAlign = 'center'
  const spread = (/** @type {number} */ px) => {
    g.font = `600 ${px}px "Segoe UI", sans-serif`
    return [...line].map((ch) => (g.measureText(ch).width + px * 0.22) / r)
  }
  // Whole, however long the names are: `times` runs, each in the middle of its share of the rim.
  const share = (Math.PI * 2) / times
  const natural = size * 0.0118
  const turns = spread(natural).reduce((a, b) => a + b, 0)
  const steps = spread(natural * Math.min(1, (share * 0.94) / turns))
  const arc = steps.reduce((a, b) => a + b, 0)
  for (let k = 0; k < times; k++) {
    let a = -Math.PI / 2 + k * share - arc / 2
    ;[...line].forEach((ch, i) => {
      a += steps[i] / 2
      g.save()
      g.translate(size / 2 + r * Math.cos(a), size / 2 + r * Math.sin(a))
      g.rotate(a + Math.PI / 2)
      g.fillText(ch, 0, 0)
      g.restore()
      a += steps[i] / 2
    })
  }
  return c
}

/**
 * The spine's strip of paper, upright: a swatch of the cover, the artist and the title down its
 * length, then the years. Fibres, faded ink, scuffed edges, creases and the odd stain; the torn
 * border is transparent.
 * @param {CanvasImageSource & { width: number, height: number }} cover @param {Album} album
 */
export function spineLabel(cover, album, w = 128) {
  const k = w / 128 // the same wear at any size
  const h = Math.round(w * 10.5)
  const { random, top, block: share, swatch: [acrossCover, downCover], face, artistFirst, upper } = chances(album.id)
  const { paper, ink, second } = coverColours(cover)
  const { c, g } = canvas(w, h)
  g.fillStyle = css(paper)
  g.fillRect(0, 0, w, h)

  const block = Math.round(h * share)
  const swatch = () => {
    const sh = Math.min(cover.height, (cover.width * block) / w)
    const sw = (sh * w) / block
    g.save()
    g.globalAlpha = 0.9
    g.drawImage(cover, acrossCover * (cover.width - sw), downCover * (cover.height - sh), sw, sh, 0, top ? 0 : h - block, w, block)
    g.restore()
  }
  swatch()

  // The lettering runs down the spine, as on a disc made for shelves read with the head tilted right.
  g.save()
  g.translate(w / 2, 0)
  g.rotate(Math.PI / 2)
  g.textBaseline = 'middle'
  const from = (top ? block : 0) + h * 0.035
  const room = h - block - h * 0.07
  const words = artistFirst ? [album.artist, album.title] : [album.title, album.artist]
  const text = words.map((t) => (upper ? t.toUpperCase() : t))
  let px = w * 0.56
  const width = () => text.reduce((sum, t, i) => ((g.font = face.replace('{s}', String(px * (i ? 0.84 : 1)))), sum + g.measureText(t).width), px * 0.6)
  while (width() > room && px > w * 0.2) px *= 0.94
  const start = from + Math.max(0, room - width()) * (random() < 0.5 ? 0.12 : 0.4)
  let x = start
  text.forEach((t, i) => {
    g.font = face.replace('{s}', String(px * (i ? 0.84 : 1)))
    g.fillStyle = css(i ? second : ink, 0.88)
    g.fillText(t, x, 0)
    x += g.measureText(t).width + px * 0.6
  })
  g.restore()

  // Wear, as a change of each pixel: fibres, ink that flaked off, and grey, rubbed edges.
  const img = g.getImageData(0, 0, w, h)
  const px8 = img.data
  const cloud = clouds(random)
  const fibre = seeded(`${album.id} fibre`)
  const torn = Array.from({ length: 4 }, () => random() * 20)
  const light = luma(paper) > 0.42
  const worn = /** @type {Rgb} */ (light ? [226, 220, 206] : [138, 130, 117])
  for (let y = 0; y < h; y++) {
    for (let xx = 0; xx < w; xx++) {
      const i = (y * w + xx) * 4
      const fine = fibre() - 0.5
      const [u, v] = [xx / k, y / k]
      const blot = cloud(u / 9, v / 9) * 0.6 + cloud(u / 3.2 + 7, v / 3.2) * 0.4
      const edge = Math.min(u, (w - 1) / k - u, v * 1.2, ((h - 1) / k - v) * 1.2)
      const rub = Math.max(0, 1 - edge / (2 + 20 * cloud(u / 11 + 3, v / 34 + 11) ** 2))
      const flake = Math.max(0, blot - 0.74) * 2.2
      const fade = Math.min(0.85, rub * 0.75 + flake)
      const grain = 1 + fine * 0.16 + (blot - 0.5) * 0.3 + (cloud(u / 30 + 2, v / 46 + 5) - 0.5) * 0.6
      for (let k = 0; k < 3; k++) px8[i + k] = (px8[i + k] * (1 - fade) + worn[k] * fade) * grain
      const tear = 1.2 + 3.4 * cloud(torn[0] + u / 4, torn[1] + v / 5)
      px8[i + 3] = Math.max(0, Math.min(1, (Math.min(v, (h - 1) / k - v) - tear * 1.6) / 1.5, (Math.min(u, (w - 1) / k - u) - tear * 0.35 + 0.8) / 1.2)) * 255
    }
  }
  g.putImageData(img, 0, 0)
  g.globalCompositeOperation = 'source-atop'
  for (let crease = 0; crease < 13; crease++) {
    g.strokeStyle = `rgba(${light ? '90,84,74' : '190,186,176'},${0.08 + random() * 0.2})`
    g.lineWidth = (0.6 + random()) * k
    const y = random() * h
    const xx = random() < 0.5 ? 0 : w
    g.beginPath()
    g.moveTo(xx, y)
    g.quadraticCurveTo(w / 2, y + (random() * 24 - 12) * k, xx ? w * random() * 0.6 : w * (0.4 + random() * 0.6), y + (random() * 50 - 25) * k)
    g.stroke()
  }
  return c
}

/** A title cut to fit. What closes it, «(… remix)», is what tells two versions apart, so it stays. @param {string} title @param {(text: string) => boolean} fits */
function fitted(title, fits) {
  if (fits(title)) return title
  const end = title.lastIndexOf(' (')
  const tail = end > 0 && fits(`${title.slice(0, 5)}…${title.slice(end)}`) ? title.slice(end) : ''
  let head = title.slice(0, tail ? end : undefined)
  while (head && !fits(`${head}…${tail}`)) head = head.slice(0, -1).trimEnd()
  return `${head}…${tail}`
}

/**
 * The track list, as ink on the inside of the lid, in the spine's own lettering. Not a picture but
 * three masks: the ink as new in red, the ink that is left in green, the numbers in blue.
 * @param {CanvasImageSource} cover @param {Album} album @param {string[]} titles @param {number} [w] @param {number[]} [quiet] the ones that cannot sound: paler, and struck out
 * @returns {{ list: OffscreenCanvas, lengths: number[], vivid: Rgb }} how far each line reaches, and the ink of the one that sounds
 */
export function trackList(cover, album, titles, w = 1408, quiet = []) {
  const { rows, size } = listLayout(titles.length)
  const cm = w / PRINT.width
  const { c, g } = canvas(w, Math.round(PRINT.height * cm))
  g.fillStyle = '#000'
  g.fillRect(0, 0, c.width, c.height)
  g.textBaseline = 'middle'
  const { random, face } = chances(album.id)
  const fontAt = (/** @type {number} */ cmHigh) => (g.font = face.replace('{s}', (cmHigh * cm).toFixed(1)))
  const digits = String(titles.length).length
  const lengths = rows.map((row, i) => {
    const y = (row.y + row.height * 0.5) * cm
    fontAt(size * 0.8)
    const margin = rows.length > 1 ? g.measureText('0'.repeat(digits)).width + size * 0.62 * cm : 0
    g.fillStyle = '#f0f'
    g.textAlign = 'right'
    if (margin) g.fillText(String(i + 1), row.x * cm + margin - size * 0.62 * cm, y)
    g.textAlign = 'left'
    g.fillStyle = quiet.includes(i) ? '#800' : '#f00'
    const room = row.width * cm - margin
    fontAt(size)
    const wide = (/** @type {string} */ t) => g.measureText(t).width
    // Narrower letters before losing any.
    const squeeze = Math.min(1, Math.max(0.8, room / wide(titles[i])))
    const text = fitted(titles[i], (t) => wide(t) * squeeze <= room)
    g.save()
    g.translate(row.x * cm + margin, y)
    g.scale(squeeze, 1)
    g.fillText(text, 0, 0)
    if (size < 0.42) {
      // Small letters lose their thin strokes on the way to the screen.
      g.strokeStyle = '#f00'
      g.lineWidth = size * cm * 0.035
      if (!quiet.includes(i)) g.strokeText(text, 0, 0)
    }
    if (quiet.includes(i)) g.fillRect(0, -size * cm * 0.02, wide(text), Math.max(1.5, size * cm * 0.05))
    g.restore()
    return (margin + wide(text) * squeeze) / cm
  })

  const cloud = clouds(random)
  const wear = size < 0.42 ? 0.5 : 1 // small letters have little to lose
  const img = g.getImageData(0, 0, c.width, c.height)
  const d = img.data
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      // Letters have no green yet. A symbol brings colours of its own, and its ink is the strongest of them.
      if (d[i + 1]) [d[i], d[i + 2]] = [Math.max(d[i], d[i + 1], d[i + 2]), 0]
      if (!d[i]) continue
      const [u, v] = [(x * 1408) / w, (y * 1408) / w]
      const blot = cloud(u / 7, v / 7) * 0.5 + cloud(u / 2.6 + 5, v / 2.6) * 0.5
      const flake = Math.max(0, blot - 0.62) * 4.2 * wear
      const thin = 1 - 0.32 * wear * cloud(u / 80 + 3, v / 55 + 9)
      d[i + 1] = d[i] * Math.max(0.08, thin - flake)
    }
  }
  g.putImageData(img, 0, 0)

  const { ink } = coverColours(cover)
  const colourful = Math.max(...ink) - Math.min(...ink) > 60
  // On black plastic, so light enough to read whatever the cover is.
  let vivid = /** @type {Rgb} */ (colourful ? ink : [255, 226, 178])
  while (luma(vivid) < 0.76) vivid = mix(vivid, [255, 255, 255], 0.08)
  return { list: c, lengths, vivid }
}

/** The paper and the ink of an album's booklet: the spine's, with ink that reads. `vivid`: the title's. @typedef {{ paper: Rgb, ink: Rgb, vivid: Rgb }} Booklet */
/** @param {CanvasImageSource} cover @returns {Booklet} */
function bookletColours(cover) {
  const { paper, ink, second } = coverColours(cover)
  return luma(paper) < 0.42 ? { paper: mix(paper, [16, 16, 18], 0.15), ink: mix(second, [255, 250, 240], 0.5), vivid: ink } : { paper: mix(paper, [60, 56, 50], 0.14), ink: mix(second, [14, 12, 12], 0.75), vivid: ink }
}

/** What goes on each page of an album's booklet, for one song. @param {CanvasImageSource} cover @param {Album} album @param {string} title @param {string[]} lines */
export function bookletPages(cover, album, title, lines) {
  const { g } = canvas(1, 1)
  const { face } = chances(album.id)
  g.font = face.replace('{s}', '100')
  return { pages: printedOn(title, lines, (text, size) => (g.measureText(text).width * size) / 100), ...bookletColours(cover) }
}

/**
 * A page of the booklet: its paper, and how much ink there is in its alpha. The cover is all paper.
 * @param {CanvasImageSource & { width: number, height: number }} cover @param {Album} album @param {{ rows: import('./booklet.js').Printed[], look: Booklet } | null} page null for the cover @param {number} side
 * @returns {import('./painter.js').Pixels}
 */
export function bookletPage(cover, album, page, side) {
  const { c, g } = canvas(side, side)
  if (!page) {
    const part = Math.min(cover.width, cover.height)
    g.drawImage(cover, (cover.width - part) / 2, (cover.height - part) / 2, part, part, 0, 0, side, side)
    const { data } = g.getImageData(0, 0, side, side)
    for (let i = 3; i < data.length; i += 4) data[i] = 0
    return { data, width: side, height: side }
  }
  const { rows, look: { paper, vivid } } = page
  const cm = side / PAGE.width
  const { face } = chances(album.id)
  g.textBaseline = 'alphabetic'
  g.fillStyle = '#fff'
  for (const { line, text, y } of rows) {
    g.font = face.replace('{s}', ((line < 0 ? TYPE.title : TYPE.size) * cm).toFixed(1))
    g.fillText(text, MARGIN.left * cm, y * cm)
  }
  const { data } = g.getImageData(0, 0, c.width, c.height)
  // The title is not a line that is sung: it goes on the paper in its own ink, always whole.
  const heading = Math.max(0, ...rows.map(({ line, y }) => (line < 0 ? y + TYPE.title * 0.45 : 0))) * cm
  const random = seeded(`${album.id} booklet`)
  const cloud = clouds(random)
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const i = (y * side + x) * 4
      const ink = data[i + 3] * (0.93 + 0.07 * random())
      const [u, v] = [(x * 22) / side, (y * 22) / side]
      const grain = 1 + (random() - 0.5) * 0.035 + (cloud(u, v) - 0.5) * 0.02
      const title = y < heading ? ink / 255 : 0
      for (let k = 0; k < 3; k++) data[i + k] = (paper[k] + (vivid[k] - paper[k]) * title) * grain
      data[i + 3] = title ? 0 : ink
    }
  }
  return { data, width: side, height: side }
}

/** Fine hairlines for the plastic: direction in red and green, depth in blue. */
export function hairlines(size = 1024) {
  const random = seeded('hairlines')
  const { c, g } = canvas(size, size)
  g.fillStyle = 'rgb(128,128,0)'
  g.fillRect(0, 0, size, size)
  for (let k = 0; k < 620; k++) {
    const a = random() * Math.PI * 2
    const len = (random() ** 3 * 0.11 + 0.006) * size
    const x = random() * size
    const y = random() * size
    const bend = (random() - 0.5) * len * 0.5
    g.strokeStyle = `rgba(${Math.round(128 - 127 * Math.sin(a))},${Math.round(128 + 127 * Math.cos(a))},255,${0.12 + random() ** 2 * 0.88})`
    g.lineWidth = 0.5 + random() * 0.75
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + (Math.cos(a) * len) / 2 - Math.sin(a) * bend, y + (Math.sin(a) * len) / 2 + Math.cos(a) * bend, x + Math.cos(a) * len, y + Math.sin(a) * len)
    g.stroke()
  }
  for (let k = 0; k < 240; k++) {
    g.fillStyle = `rgba(128,128,255,${random() * 0.8})`
    g.fillRect(random() * size, random() * size, 1 + random(), 1 + random())
  }
  return c
}
