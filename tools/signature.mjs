// The signature as the person sees it: whole, short, skipped, without motion, and how long the app takes to open with it.
// The collection is made up, and the pictures are left in shots/.
//
//   node tools/signature.mjs [--gpu]
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const gpu = process.argv.includes('--gpu')
const size = gpu ? { width: 1600, height: 900, query: 'auto' } : { width: 960, height: 540, query: 'light&sharp=0.6' }
await mkdir('shots', { recursive: true })
const up = () => document.getElementById('signature') !== null
const usable = () => /** @type {any} */ (window).cds && !document.getElementById('signature')

/** Opens the page again as another day would. @param {import('puppeteer-core').Page} page @param {number | null} days since the last time */
async function another(page, days) {
  await page.evaluate((days) => {
    sessionStorage.clear()
    if (days === null) localStorage.removeItem('opened')
    else localStorage.setItem('opened', String(Date.now() - days * 864e5))
  }, days)
  await page.reload()
}

/**
 * Runs in the page: writes down the time between the pictures of the signature, what was in them, and when it
 * has gone. On a slow PC, who asks from outside comes when the moment is over.
 */
function watch() {
  const seen = /** @type {any} */ (window)
  seen.gaps = []
  seen.keys = []
  seen.drew = { pile: false, letters: false, discs: false }
  for (const what of /** @type {const} */ (['keydown', 'keyup'])) addEventListener(what, (e) => seen.keys.push(`${what} ${e.code} ${e.repeat}`), true)
  let last = 0
  requestAnimationFrame(function tick(t) {
    const there = document.getElementById('signature')
    if (there && last) seen.gaps.push(t - last)
    seen.drew.pile ||= [...document.querySelectorAll('#signature svg rect')].some((r) => Number(r.getAttribute('opacity')) > 0.5)
    seen.drew.letters ||= [...document.querySelectorAll('#signature svg > g')].some((g) => g.querySelectorAll('path').length > 5 && /** @type {SVGGElement} */ (g).style.display !== 'none')
    seen.drew.discs ||= seen.cds?.stage.drawn() > 0
    if (there || !seen.drew.discs) requestAnimationFrame(tick) // until there are discs to be seen
    else seen.usable = performance.now()
    last = t
  })
}

/** What opening cost: when the app was the person's, and the signature's pictures that came late. @param {import('puppeteer-core').Page} page */
const opening = (page) => page.waitForFunction(() => /** @type {any} */ (window).usable, { timeout: 60000 }).then(() => page.evaluate(() => {
  const { usable, gaps } = /** @type {any} */ (window)
  return { usable: Math.round(usable), pictures: gaps.length, late: gaps.filter((/** @type {number} */ g) => g > 34).length, worst: Math.round(Math.max(0, ...gaps)) }
}))

const { page, close } = await openPage({ ...size, gpu, collection: pretendCollection(30), first: true, signature: true })
try {
  // The PC of who runs this may ask for less movement, as GitHub's do.
  const motion = (/** @type {'reduce' | 'no-preference'} */ value) => page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value }])
  await page.evaluateOnNewDocument(watch)
  await motion('no-preference')
  await another(page, null)
  await page.waitForFunction(up)
  // By what it has drawn and not by the clock, which a slow PC leaves behind: the pile, and the first letters.
  for (const [name, part] of [['start', 'pile'], ['middle', 'letters']]) {
    await page.waitForFunction((part) => /** @type {any} */ (window).drew?.[part], { timeout: 20000 }, part)
    await page.screenshot({ path: `shots/signature-${name}.png` })
  }
  await page.waitForFunction(() => Number(getComputedStyle(document.getElementById('signature') ?? document.body).opacity) < 1 || !document.getElementById('signature'), { polling: 'raf', timeout: 60000 })
  await page.screenshot({ path: 'shots/signature-passage.png' })
  await page.waitForFunction(usable, { timeout: 60000 })
  console.log('ok: the first time it plays whole and gives way to the collection')

  await another(page, 3)
  const short = await opening(page)
  console.log('short:', short)
  await another(page, 31)
  const whole = await opening(page)
  console.log('whole:', whole)
  // Without a card the collection itself takes longer than the signature.
  if (gpu) assert.ok(whole.usable > 5900 && whole.usable < 8000 && short.usable > 1100 && short.usable < 3000, 'each lasts what it should')

  // The whole one, so that there is time to touch something while it plays.
  await another(page, 31)
  const where = () => page.evaluate(() => {
    const { state } = /** @type {any} */ (window).cds
    return { chosen: state.chosen !== null, goal: state.goal }
  })
  await page.waitForFunction(up)
  await page.mouse.click(400, 300)
  console.log('skipped by a click:', await opening(page))
  assert.deepEqual(await where(), { chosen: false, goal: 0 }, 'the click that skipped it moved the app')
  await another(page, 31)
  await page.waitForFunction(up)
  await page.keyboard.down('ArrowRight')
  console.log('skipped by a key:', await opening(page))
  await page.keyboard.down('ArrowRight') // held down, it repeats
  await page.keyboard.up('ArrowRight')
  assert.deepEqual(await where(), { chosen: false, goal: 0 }, 'the key that skipped it moved the app')
  await page.keyboard.press('ArrowRight')
  await page.waitForFunction(() => /** @type {any} */ (window).cds.state.goal === 1, { timeout: 20000 })
    .catch(async (error) => Promise.reject(new Error(`the next key did not move it: ${JSON.stringify(await page.evaluate(() => /** @type {any} */ (window).keys))} ${JSON.stringify(await where())}`, { cause: error })))
  console.log('ok: a click and a key skip it and do nothing else; the next key moves')

  await page.reload()
  await page.waitForFunction(() => /** @type {any} */ (window).cds, { timeout: 60000 })
  assert.equal(await page.evaluate(up), false)
  console.log('without it:', await opening(page))

  await motion('reduce')
  await another(page, null)
  console.log('reduced motion:', await opening(page))
} finally {
  await close()
}
process.exit()
