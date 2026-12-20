// The card is taken away while the page is still making its things: at each of its programs in turn when it was
// coming back from another fall, and at the first, the middle and the last while the page was starting. The discs have to come back every time,
// or, when there was not even a scene yet, the page has to say that there is no card.
//
//   node tools/falls.mjs
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { openPage } from './browser.mjs'
import { JPEG } from './made.mjs'

const collection = {
  albums: Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, title: `Disc ${i}`, artist: 'Nobody', year: 2000 + i, tracks: 1, hasCover: true })),
  cover: async () => ({ bytes: JPEG, type: 'image/jpeg' }),
  tracks: () => [],
  audio: async () => null
}

/**
 * In the page: `falls.at` is the program at which the card is taken away; it comes back by itself. As with a
 * real one, for a moment nothing can be made and the page has not been told yet.
 */
function trap() {
  const falls = Object.assign(window, { falls: { at: Number(sessionStorage.getItem('fall') ?? 0), made: 0, fallen: 0, dying: false, /** @type {() => void} */ now() {} } }).falls
  const link = WebGL2RenderingContext.prototype.linkProgram
  WebGL2RenderingContext.prototype.linkProgram = function (/** @type {WebGLProgram} */ program) {
    const card = this.getExtension('WEBGL_lose_context')
    if (falls.made === 0) this.canvas.addEventListener('webglcontextlost', () => setTimeout(() => card?.restoreContext(), 50))
    falls.now = () => (falls.fallen++, falls.dying = false, card?.loseContext())
    if (++falls.made === falls.at) {
      falls.dying = true
      setTimeout(falls.now)
    }
    if (!falls.dying) link.call(this, program)
  }
}

/** @param {'again' | 'start'} when */
async function look(when) {
  const { page, close } = await openPage({ width: 480, height: 320, gpu: false, collection, query: 'light&sharp=0.3', signature: when === 'start' })
  // The middle of the picture, where there is a disc and nothing else.
  const bright = async () => Math.max(...(await sharp(await page.screenshot({ clip: { x: 190, y: 90, width: 100, height: 100 } })).stats()).channels.slice(0, 3).map((c) => c.stdev))
  const seen = async (/** @type {number} */ ms) => {
    for (const end = performance.now() + ms; performance.now() < end; await new Promise((resolve) => setTimeout(resolve, 100))) {
      if (when === 'start' && await page.evaluate(() => document.querySelector('#note.on')?.textContent?.includes('graphics card'))) return true
      if (await page.evaluate(() => /** @type {any} */ (window).cds?.ready() && !document.getElementById('signature')) && (await bright()) > whole / 2) return true
    }
    return false
  }
  /** @type {number[]} */
  const black = []
  let whole = 10
  let tried = 0
  try {
    await page.evaluateOnNewDocument(trap)
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
    await page.reload()
    assert.ok(await seen(20000), 'there are discs to begin with')
    whole = await bright()
    const programs = await page.evaluate(() => /** @type {any} */ (window).falls.made)
    for (const n of when === 'start' ? [1, Math.ceil(programs / 2), programs] : Array.from({ length: programs }, (_, i) => i + 1)) {
      if (when === 'start') {
        await page.evaluate((n) => (sessionStorage.setItem('fall', String(n)), sessionStorage.removeItem('signed')), n)
        await page.reload()
      } else {
        await page.keyboard.press('?') // the help, which is on glass: that is made again too
        await page.evaluate((n) => {
          const { falls } = /** @type {any} */ (window)
          Object.assign(falls, { at: falls.made + n, fallen: 0 })
          falls.now()
        }, n)
      }
      await new Promise((resolve) => setTimeout(resolve, 600))
      await page.keyboard.press('Escape')
      const back = await seen(5000)
      if (when === 'again' && back && (await page.evaluate(() => /** @type {any} */ (window).falls.fallen)) < 2) break // it makes no more than these
      tried++
      if (!back) {
        black.push(n)
        break
      }
    }
    return { tried, black }
  } finally {
    await close()
  }
}

const [again, start] = await Promise.all([look('again'), look('start')])
for (const [when, { tried, black }] of /** @type {const} */ ([['a second fall', again], ['a fall while starting', start]])) console.log(`    ${when}, at ${tried} of the programs: black at ${black.join(', ') || 'none'}`)
assert.deepEqual([again.black, start.black], [[], []], 'the discs did not come back')
console.log('ok  the discs come back wherever the card falls')
