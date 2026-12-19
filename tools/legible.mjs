// Whether everything on the controls is read over covers made to be hard: pale, of strong colours, half white
// and half black, and one alone in the dark. Each letter is compared with what is right behind it on the page.
// It fails under 4.5 to 1, or 3 to 1 for a drawing. The covers are invented.
//
//   node tools/legible.mjs [--over black,pale,colour,halves] [--moving] [--out folder] [--query light] [--view floor] [--gpu fast|integrated|none]
//
// --moving looks also while the discs go by; --out keeps the pictures. `none` draws with the processor, and takes minutes.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { openPage } from './browser.mjs'

const { values } = parseArgs({ options: { over: { type: 'string', default: 'black,pale,colour,halves' }, moving: { type: 'boolean' }, out: { type: 'string' }, query: { type: 'string', default: '' }, view: { type: 'string', default: 'floor' }, size: { type: 'string', default: '1920x1080' }, gpu: { type: 'string', default: 'fast' } } })
const [WIDTH, HEIGHT] = values.size.split('x').map(Number)
const LEAST = { text: 4.5, icon: 3 }
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
if (values.out) await mkdir(values.out, { recursive: true })

const svg = (/** @type {string} */ inside) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">${inside}</svg>`)).png().toBuffer()
const name = (/** @type {string} */ ink, /** @type {number} */ i) => `<text x="70" y="150" font-family="Georgia" font-size="96" fill="${ink}">Number ${i + 1}</text>`
/** @type {Record<string, (i: number) => string>} */
const COVERS = {
  black: (i) => `<rect width="1000" height="1000" fill="#0c0b0e"/>${name('#6d655c', i)}`,
  pale: (i) => {
    const [paper, ink] = [['#f4f2ec', '#22222a'], ['#e9efe4', '#3f7a52'], ['#efe3e2', '#8a3a5a'], ['#ffffff', '#b23a2e'], ['#e8dfc8', '#4a4238'], ['#e6edf3', '#3d6b96']][i % 6]
    const shape = [`<circle cx="320" cy="640" r="210" fill="none" stroke="${ink}" stroke-width="14"/>`, `<path d="M120 860L500 420L880 860z" fill="${ink}"/>`, `<rect x="90" y="560" width="820" height="22" fill="${ink}"/><rect x="90" y="620" width="520" height="22" fill="${ink}"/>`][i % 3]
    return `<rect width="1000" height="1000" fill="${paper}"/>${name(ink, i)}${shape}`
  },
  colour: (i) => {
    const [a, b, c] = [['#ff5a36', '#b04de0', '#ff9f1c'], ['#3ddc2f', '#7a4ea3', '#b7f03a'], ['#3d7dff', '#67d6c0', '#1b2bd0'], ['#ffd21f', '#ff3d7f', '#ff8a00'], ['#e0568f', '#4420a8', '#ff7ab8'], ['#00a88f', '#f2e14c', '#016a8c']][i % 6]
    return `<defs><linearGradient id="g" x1="${(i * 37) % 100}%" y1="0%" x2="100%" y2="100%"><stop offset="0" stop-color="${a}"/><stop offset=".5" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs><rect width="1000" height="1000" fill="url(#g)"/>${name('#fff', i)}`
  },
  halves: (i) => [
    `<rect width="1000" height="1000" fill="#fff"/><rect x="500" width="500" height="1000" fill="#000"/>`,
    `<rect width="1000" height="1000" fill="#000"/><path d="M0 0H1000L0 1000z" fill="#fff"/>`,
    `<rect width="1000" height="1000" fill="#fff"/><rect y="500" width="1000" height="500" fill="#000"/>`,
    `<rect width="1000" height="1000" fill="#fff"/>${Array.from({ length: 5 }, (_, k) => `<rect x="${k * 200}" width="100" height="1000" fill="#000"/>`).join('')}`,
    `<rect width="1000" height="1000" fill="#000"/><circle cx="500" cy="500" r="330" fill="#fff"/>`,
    `<rect width="1000" height="1000" fill="#808080"/><path d="M0 1000L1000 0V1000z" fill="#fff"/>`
  ][i % 6]
}
/** @param {string} over */
async function collection(over) {
  const covers = await Promise.all(Array.from({ length: 12 }, (_, i) => svg(COVERS[over](i))))
  return {
    albums: Array.from({ length: 30 }, (_, i) => ({ id: `l${String(i).padStart(12, '0')}`, title: `Record number ${i + 1}`, artist: `Somebody ${String(Math.floor(i / 3) + 1).padStart(3, '0')}`, year: 1960 + i, tracks: 10, hasCover: true })),
    cover: async (/** @type {string} */ id) => ({ bytes: covers[Number(id.slice(1)) % covers.length], type: 'image/png' }),
    tracks: (/** @type {string} */ id) => Array.from({ length: 10 }, (_, i) => ({ id: `t${id.slice(1)}${i}`, title: `Song ${i + 1}`, seconds: 200 })),
    audio: async () => ({ path: '', size: 0, missing: 'file_gone' })
  }
}

const linear = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4))

const STILL = '*, *::before, *::after { transition: none !important; animation: none !important }'
const READ = '#views button, #more, #close-up button, #note, #menu'
const GONE = `${STILL} :is(${READ}), #menu * { -webkit-text-fill-color: transparent !important } :is(#more, #close-up, #menu) svg, #menu input { opacity: 0 !important }`
const ALONE = `${STILL} #stage { opacity: 0 } body * { background-color: transparent !important; box-shadow: none !important } :is(${READ}), #menu * { -webkit-text-fill-color: #fff !important; color: #fff !important } #menu input { --cream: #fff } [aria-pressed]::before, [aria-pressed] span::before { display: none !important }`
/** @param {import('puppeteer-core').Page} page */
const shot = async (page) => {
  const { data, info } = await sharp(/** @type {Buffer} */ (await page.screenshot())).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
/**
 * Each thing that is read against what is right behind it. Three pictures of the same moment: as it is,
 * without its letters, and only its letters. Of each, the contrast that 95 of each 100 of its points have at the least.
 * @param {import('puppeteer-core').Page} page
 */
async function contrast(page) {
  const boxes = await page.evaluate(() => [...document.querySelectorAll('#views button, #more, #close-up button, #note.on, #menu .sounds, #menu .time, #menu button, #menu input')].flatMap((e) => {
    if (e.closest('[disabled]') || !e.checkVisibility({ opacityProperty: true })) return []
    /** @type {{ says: string, kind: 'text' | 'icon', x: number, y: number, width: number, height: number }[]} */
    const all = []
    const keep = (/** @type {Element | Range} */ of, /** @type {'text' | 'icon'} */ kind) => {
      const { x, y, width, height } = of.getBoundingClientRect()
      if (width) all.push({ says: (e.textContent || e.getAttribute('aria-label') || e.id).trim().slice(0, 24), kind, x, y, width, height })
    }
    if (e instanceof HTMLInputElement) keep(e, 'icon')
    for (const svg of e.querySelectorAll('svg')) keep(svg, 'icon')
    const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      if (!walker.currentNode.parentElement?.checkVisibility()) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      keep(range, 'text')
    }
    return all
  }))
  const set = (/** @type {string} */ css) => page.evaluate(async (css) => {
    document.getElementById('for-measuring')?.remove()
    document.head.append(Object.assign(document.createElement('style'), { id: 'for-measuring', textContent: css }))
    const { cds } = /** @type {any} */ (window)
    cds.render()
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, css)
  await set(STILL) // the same moment in all three, also when the discs are on their way
  const as = await shot(page)
  await set(GONE)
  const without = await shot(page)
  await set(ALONE)
  const mask = await shot(page)
  await set('')
  const light = (/** @type {Uint8Array} */ d, /** @type {number} */ i) => 0.2126 * linear[d[i]] + 0.7152 * linear[d[i + 1]] + 0.0722 * linear[d[i + 2]]
  return boxes.map((b) => {
    const all = []
    for (let y = Math.max(0, Math.floor(b.y)); y < Math.min(as.height, b.y + b.height); y++) for (let x = Math.max(0, Math.floor(b.x)); x < Math.min(as.width, b.x + b.width); x++) {
      const i = (y * as.width + x) * 3
      if (mask.data[i] < 245) continue
      const [p, q] = [light(as.data, i), light(without.data, i)]
      all.push((Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05))
    }
    all.sort((a, c) => a - c)
    return { says: b.says, kind: b.kind, points: all.length, least: all[Math.floor(all.length * 0.05)] ?? 0 }
  }).filter((b) => b.points > 12)
}

/** @type {string[]} */
const unread = []
/** @param {import('puppeteer-core').Page} page @param {string} where */
async function look(page, where) {
  const all = await contrast(page)
  assert.ok(all.length, `nothing to read: ${where}`)
  const least = (/** @type {'text' | 'icon'} */ kind) => all.filter((b) => b.kind === kind).sort((a, b) => a.least - b.least)[0]
  const said = /** @type {const} */ (['text', 'icon']).map(least).filter(Boolean).map((b) => `${b.kind} ${b.least.toFixed(2)} "${b.says}"`)
  const under = all.filter((b) => b.least < LEAST[b.kind])
  const dark = await page.evaluate(() => {
    const seen = /** @type {any} */ (window).cds.placed().filter((/** @type {any} */ p) => p.seen)
    return `${seen.filter((/** @type {any} */ p) => p.lit < 0.5).length} of ${seen.length} cases dark`
  })
  console.log(`${under.length ? 'BAD' : 'ok '} ${where}: at the least ${said.join(', ')}; ${dark}`)
  unread.push(...under.map((b) => `${where}: "${b.says}" ${b.least.toFixed(2)}`))
}
/** Until what comes and goes has come, however busy the card is. @param {import('puppeteer-core').Page} page */
const settle = (page) => page.evaluate(async (times) => {
  const { cds } = /** @type {any} */ (window)
  cds.freeze(true)
  for (let i = 0; i < times; i++) {
    cds.render()
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}, values.gpu === 'none' ? 12 : 40) // drawn by the processor each is long, and they count by time

for (const over of values.over.split(',')) {
  const { page, close } = await openPage({ query: `sharp=1&${values.query}`, width: WIDTH, height: HEIGHT, gpu: values.gpu === 'fast' ? true : values.gpu === 'none' ? false : 'integrated', collection: await collection(over) })
  try {
    /** @param {string} scene */
    const keep = async (scene) => {
      await settle(page)
      if (values.out) await page.screenshot({ path: join(values.out, `${over}-${scene}.png`) })
      await look(page, `${over}, ${scene}`)
    }
    await page.evaluate((view) => {
      const { cds } = /** @type {any} */ (window)
      cds.player.position = () => ({ at: 61, of: 200 })
      Object.assign(cds.now, { albumId: cds.albums[12].id, playing: true })
      cds.hud.come(6e6)
      cds.show(view)
    }, values.view)
    for (const scene of ['view', 'case']) {
      await page.evaluate((scene) => {
        const { cds } = /** @type {any} */ (window)
        cds.freeze(false)
        if (scene === 'case') cds.choose(cds.state.goal)
        // Something went wrong, and it is said over the discs.
        const note = /** @type {HTMLElement} */ (document.getElementById('note'))
        note.textContent = 'The file is gone. Song 1'
        note.className = 'on'
      }, scene)
      await wait(1900)
      await keep(scene)
      await page.evaluate(() => (/** @type {HTMLElement} */ (document.getElementById('note')).className = ''))
      await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
      await page.click('#more')
      await page.mouse.move(900, 500)
      await wait(900)
      await keep(`${scene} and menu`)
      if (scene === 'view' && values.moving) await goingBy(page, over)
      await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
      await page.keyboard.press('Escape')
      await wait(500)
    }
  } finally {
    await close()
  }
}
assert.deepEqual(unread, [])
process.exit()

/** Ten moments of the discs going by behind the menu, at a hand's pace. @param {import('puppeteer-core').Page} page @param {string} over */
async function goingBy(page, over) {
  await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    const real = performance.now.bind(performance)
    let t = real()
    performance.now = () => t
    Object.assign(window, { onward: () => (t += 1000 / 60), back: () => (performance.now = real) })
    cds.state.goal += 10
  })
  for (let i = 0; i < 10; i++) {
    await page.evaluate(async () => {
      const { cds, onward } = /** @type {any} */ (window)
      const { state } = cds
      for (let k = 0; k < 16; k++) {
        onward()
        const { goal } = state
        state.goal = Math.min(goal, state.scroll + 0.75)
        cds.step(1 / 60)
        state.goal = goal
        cds.render()
        await new Promise((resolve) => setTimeout(resolve, 4))
      }
    })
    await look(page, `${over}, moving ${i + 1}`)
  }
  await page.evaluate(() => /** @type {any} */ (window).back())
}
