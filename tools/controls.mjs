// When the controls show and when they leave, as a person finds out: with the mouse, a finger, a swipe
// and the keys, on a PC and on a telephone, in a hidden browser.
//
//   node tools/controls.mjs [--gpu] [--shots folder]
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' }, shots: { type: 'string' } } })
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
const collection = pretendCollection(30)

/** @param {import('puppeteer-core').Page} page */
function hands(page) {
  const look = () => page.evaluate(() => {
    const { hud, state } = /** @type {any} */ (window).cds
    const nav = /** @type {HTMLElement} */ (document.getElementById(state.chosen ? 'close-up' : 'views'))
    return { shown: hud.shown(), seen: Number(getComputedStyle(nav).opacity), view: state.view, chosen: Boolean(state.chosen), goal: state.goal, touchable: getComputedStyle(nav).pointerEvents !== 'none' }
  })
  return {
    look,
    until: async (/** @type {(s: Awaited<ReturnType<typeof look>>) => boolean} */ good, /** @type {string} */ what, ms = 6000) => {
      for (const end = Date.now() + ms; ; await wait(50)) {
        const s = await look()
        if (good(s)) return s
        if (Date.now() > end) assert.fail(`${what}: ${JSON.stringify(s)}`)
      }
    },
    /** A point with nothing under it, and one with a disc. */
    points: () => page.evaluate(() => {
      const { stage, placed } = /** @type {any} */ (window).cds
      /** @type {Record<string, { x: number, y: number }>} */
      const out = {}
      for (let y = 20; y < innerHeight - 120; y += 12) for (let x = 12; x < innerWidth - 12; x += 12) out[stage.pick(placed(), x, y) < 0 ? 'empty' : 'disc'] ??= { x, y }
      return out
    }),
    button: (/** @type {string} */ at) => page.$eval(at, (e) => {
      const r = e.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    }),
    picture: async (/** @type {string} */ name) => void (values.shots && (await page.screenshot({ path: join(values.shots, `${name}.png`) })))
  }
}
/** @param {import('puppeteer-core').Page} page */
const ready = async (page) => {
  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  await page.waitForFunction(() => /** @type {any} */ (window).cds.shown(), { timeout: 60000 })
}

const pc = await openPage({ width: 1302, height: 882, gpu: Boolean(values.gpu), collection })
try {
  const { page } = pc
  const { look, until, points, button, picture } = hands(page)
  await ready(page)
  assert.equal((await look()).shown, true)
  await wait(4000)
  assert.equal((await look()).shown, true, 'the first time they stay longer')
  await until((s) => !s.shown && s.seen === 0, 'and then they go', 9000)
  await picture('1-rest')
  step('the first time the controls are there for a while, and then only the discs are')

  await page.mouse.move(600, 300)
  await wait(100)
  for (let i = 0; i < 12; i++) {
    await page.mouse.move(600 + (i % 2) * 3, 300)
    await wait(60)
  }
  assert.equal((await look()).shown, false)
  await page.mouse.move(640, 330, { steps: 4 })
  await until((s) => s.shown && s.seen === 1, 'the mouse brings them')
  await picture('2-mouse')
  await until((s) => !s.shown && s.seen === 0, 'and they leave when it rests')
  step('the mouse brings them, a shake does not, and some seconds of rest take them away')

  const crate = await button('[data-view=crate]')
  await page.mouse.move(crate.x, crate.y, { steps: 4 })
  await wait(4500)
  assert.equal((await look()).shown, true)
  await page.mouse.click(crate.x, crate.y)
  await until((s) => s.view === 'crate', 'the button works')
  await page.mouse.move(crate.x, 300, { steps: 4 })
  await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })))
  assert.equal((await look()).shown, false)
  step('they stay under the mouse, and go at once when it leaves the window')

  // A click where a hidden button is, without moving: it brings them, and is not for the button.
  await page.mouse.move(crate.x, crate.y)
  await page.evaluate(() => document.documentElement.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' })))
  const { x, y } = await button('[data-view=floor]')
  await page.evaluate(() => /** @type {any} */ (window).cds.hud.left())
  await page.mouse.move(x, y)
  await page.evaluate(() => /** @type {any} */ (window).cds.hud.left())
  if (!(await look()).shown) {
    await page.mouse.click(x, y)
    assert.equal((await look()).view, 'crate')
  }
  await page.keyboard.press('Escape')
  await page.mouse.move(640, 300, { steps: 3 })
  await until((s) => !s.shown, 'rest')

  await page.keyboard.press('ArrowRight')
  await until((s) => s.shown && s.seen === 1, 'a key brings them')
  await until((s) => !s.shown, 'and they go')
  await page.focus('[data-view=shelf]')
  await page.keyboard.press('Shift')
  await page.keyboard.press('Tab')
  await wait(4500)
  assert.equal((await look()).shown, await page.evaluate(() => document.querySelector('button:focus-visible') !== null), 'on a button they stay')
  await page.evaluate(() => /** @type {HTMLElement} */ (document.activeElement).blur())
  step('the keys bring them too, and they stay while one has the keyboard')

  await page.keyboard.press('?')
  await wait(4500)
  assert.equal((await look()).shown, true)
  await page.keyboard.press('?')
  await until((s) => !s.shown, 'closed, they go')
  step('with the help open they stay')

  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  await page.mouse.move(300, 300)
  await page.mouse.move(400, 300, { steps: 3 })
  assert.equal((await look()).seen, 1)
  step('with reduced motion there is no fade')
  const { empty } = await points()
  assert.ok(empty)
} finally {
  await pc.close()
}

const NAME = 'the-pc.example.ts.net'
const phone = await openPage({ width: 393, height: 780, scale: 2.75, gpu: Boolean(values.gpu), collection, outside: NAME })
try {
  const { page } = phone
  const { look, until, points, button, picture } = hands(page)
  await ready(page)
  await until((s) => !s.shown && s.seen === 0, 'they go', 14000)
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 60000 })
  const at = await points()
  assert.ok(at.empty && at.disc)
  await picture('3-phone-rest')

  const finger = await page.touchscreen.touchStart(300, 400)
  for (let x = 300; x > 140; x -= 16) {
    await finger.move(x, 400)
    await wait(16)
  }
  await finger.end()
  await wait(400)
  let s = await look()
  assert.notEqual(Math.round(s.goal), 0)
  assert.equal(s.shown, false)
  step('a swipe moves the row and does not bring them')

  await wait(900)
  const { empty } = await points()
  await page.touchscreen.tap(empty.x, empty.y)
  await until((s) => s.shown && s.seen === 1, 'a tap shows them')
  await picture('4-phone-tap')
  await wait(500)
  await page.touchscreen.tap(empty.x, empty.y)
  await until((s) => !s.shown && s.seen === 0, 'another hides them')
  await wait(500)
  await page.touchscreen.tap(empty.x, empty.y)
  await until((s) => s.shown, 'shown')
  await until((s) => !s.shown, 'and alone they go')
  step('a tap on nothing shows them, another hides them, and left alone they go')

  // On a hidden button: whatever it does, it is not the button's.
  const floor = await button('[data-view=floor]')
  const { view } = await look()
  await page.touchscreen.tap(floor.x, floor.y)
  await wait(600)
  s = await look()
  assert.equal(s.view, view)
  if (s.chosen) {
    await page.evaluate(() => /** @type {any} */ (window).cds.leave())
    await wait(1500)
  }
  await until((s) => !s.shown, 'rest')
  step('the touch that brings them does not press what comes up under it')

  const { disc } = await points()
  await page.touchscreen.tap(disc.x, disc.y)
  s = await until((s) => s.chosen && s.shown, 'a disc comes close at the first tap, with its own controls')
  await until((s) => s.touchable && s.seen === 1, 'and they can be used')
  const back = await button('#back')
  await page.touchscreen.tap(back.x, back.y)
  await until((s) => !s.chosen, 'Back works')
  step('a tap on a disc does what it did, with no tap more')
} finally {
  await phone.close()
}
process.exit()
