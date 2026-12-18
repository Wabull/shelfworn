// Uses the page the way a person does, mouse and keys, in a hidden browser with a pretend B-Side.
//
//   node tools/try.mjs [--gpu] [--clip folder]
//
// Leaves pictures of each step in shots/try-*.png. Nothing sounds.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' } } })
const player = { state: 'stopped', albumId: /** @type {string | null} */ (null), trackId: /** @type {string | null} */ (null) }
/** @type {any[]} */
const calls = []
const ask = async (/** @type {any} */ { tool, args }) => {
  if (tool !== 'now_playing') calls.push({ tool, ...args })
  if (tool === 'play') Object.assign(player, { state: 'playing', albumId: args.albumId, trackId: args.trackId ?? null })
  if (tool === 'control') player.state = args.action === 'pause' ? 'paused' : 'playing'
  return { status: 200, body: { data: /** @type {any} */ ({ ...player }) } }
}
const [width, height] = [1302, 882]
await mkdir('shots', { recursive: true })
const { page, close } = await openPage({ width, height, gpu: Boolean(values.gpu), ask, output: 'aimp' })
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const look = () => page.evaluate(() => {
  const { state, now, discOf } = /** @type {any} */ (window).cds
  const c = state.chosen
  return { view: state.view, goal: state.goal, scroll: state.scroll, now: { ...now }, chosen: c && { id: c.album.id, open: c.open, yaw: c.yaw, ...discOf(c.album.id) } }
})
const picture = (/** @type {string} */ name) => page.screenshot({ path: `shots/try-${name}.png` })
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
try {
  await page.evaluate(() => /** @type {any} */ (window).cds.freeze(false))
  await page.waitForFunction(() => /** @type {any} */ (window).cds.ready(), { timeout: 30000 })
  await wait(1500)

  for (const view of ['wave', 'shelf', 'arc', 'skewed']) {
    await page.click(`[data-view=${view}]`)
    await wait(260)
    await picture(`to-${view}`)
    await wait(1100)
    assert.equal((await look()).view, view)
  }
  step('the four buttons change the view')
  await page.keyboard.press('3')
  await wait(200)
  await page.keyboard.press('2')
  await wait(150)
  await page.keyboard.press('4')
  await wait(1500)
  assert.equal((await look()).view, 'arc')
  step('a change of mind half way ends in the last view asked for')

  await page.mouse.move(width / 2, height / 2)
  await page.mouse.wheel({ deltaY: 100 })
  await wait(1600)
  let s = await look()
  assert.equal(s.goal, 1)
  assert.equal(s.scroll, 1)
  await page.keyboard.press('ArrowLeft')
  await wait(1300)
  assert.equal((await look()).scroll, 0)
  step('the wheel and the arrows move one case and settle on it')

  await page.mouse.click(width / 2, height / 2)
  await wait(1500)
  s = await look()
  assert.ok(s.chosen, 'a click brings the case close')
  await page.mouse.click(width / 2, height / 2)
  await wait(1300)
  s = await look()
  assert.equal(s.chosen.open, 1)
  step('a click brings a case close, another opens it')
  assert.equal(s.chosen.whirl, 0)

  await page.mouse.click(width * 0.665, height * 0.42) // the disc itself
  await wait(500)
  const starting = (await look()).chosen.whirl
  await wait(3500)
  const going = (await look()).chosen
  assert.deepEqual(calls, [{ tool: 'play', albumId: going.id }])
  assert.ok(starting > 0 && starting < 0.9 * going.whirl, `it starts gently: ${starting} then ${going.whirl}`)
  assert.equal(await page.$eval('#play span', (e) => e.textContent), 'Pause')
  await picture('playing')
  step('playing asks B-Side for that album and the disc gathers speed')

  // Where the third line of the list lies on the page, found the way a hand would: by what is under it.
  const third = await page.evaluate(() => {
    const { stage, state, placed } = /** @type {any} */ (window).cds
    const { rows } = state.chosen.list.layout
    for (let y = 200; y < 700; y += 3) for (let x = 250; x < 640; x += 5) {
      const at = stage.onList(placed()[0], x, y)
      if (at && Math.abs(at.x - rows[2].x - 0.9) < 0.15 && Math.abs(at.y - rows[2].y - rows[2].height / 2) < 0.12) return { x, y, id: state.chosen.list.tracks[2].id }
    }
    throw new Error('the list is nowhere')
  })
  await page.mouse.move(third.x, third.y)
  await wait(400)
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).cds.state.chosen.list.over), 2)
  await page.mouse.click(third.x, third.y)
  await wait(1600)
  assert.deepEqual(calls.at(-1), { tool: 'play', albumId: going.id, trackId: third.id })
  const lit = await page.evaluate(() => /** @type {any} */ (window).cds.state.chosen.list.lit[0])
  assert.ok(lit.row === 2 && lit.amount > 0.9, 'its line lights up')
  assert.equal((await look()).chosen.open, 1)
  await picture('track')
  step('touching a track plays the album from it, lights its line and leaves the lid open')

  await page.mouse.move(width * 0.665, height * 0.42)
  await page.mouse.wheel({ deltaY: -100 })
  await page.mouse.wheel({ deltaY: -100 })
  await wait(300)
  await picture('volume')
  assert.equal(calls.at(-1)?.tool, 'set_volume')
  assert.equal((await look()).chosen.yaw, going.yaw)
  step('with the lid open the wheel is the volume, and the case stays still')

  player.state = 'paused' // paused from AIMP or B-Side, not from here
  await wait(1500)
  const slowing = (await look()).chosen.whirl
  await wait(8000)
  const still = (await look()).chosen
  assert.ok(slowing > 0 && slowing < going.whirl, `it slows down: ${slowing}`)
  assert.equal(still.whirl, 0)
  const rest = await page.evaluate(() => /** @type {any} */ (window).cds.frames.length)
  await wait(300)
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).cds.frames.length), rest)
  step('a pause made elsewhere brakes the disc, and a still picture is not redrawn')

  assert.equal(await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.getElementById('close-up'))).opacity), '0')
  await page.mouse.move(700, 400)
  await wait(500)
  assert.equal(await page.evaluate(() => getComputedStyle(/** @type {Element} */ (document.getElementById('close-up'))).opacity), '1')
  step('the buttons hide from a still hand and come back with it')
  await page.mouse.down()
  await page.mouse.move(1000, 420, { steps: 12 })
  await page.mouse.up()
  await wait(1500)
  const turned = (await look()).chosen
  assert.ok(turned.yaw > 1, `a drag turns the case: ${turned.yaw}`)
  assert.equal(turned.open, 1)
  step('a drag turns the case without closing it')

  await page.keyboard.press('Escape')
  await wait(1800)
  s = await look()
  assert.equal(s.chosen, null)
  assert.equal(s.view, 'arc')
  step('Escape goes back to the same view')

  player.state = 'playing'
  const disc = () => page.evaluate((id) => /** @type {any} */ (window).cds.discOf(id), going.id)
  await wait(3500)
  const there = await disc()
  await wait(400)
  const later = await disc()
  assert.ok(later.whirl > 1 && Math.abs(((later.spin - there.spin + 2 * Math.PI) % (2 * Math.PI)) - 0.5) < 0.25, `it turns in the view: ${there.spin} then ${later.spin}`)
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).cds.albums.filter((/** @type {any} */ a) => /** @type {any} */ (window).cds.discOf(a.id).whirl).length), 1)
  step('the disc that sounds turns in the view too, and only that one')
  await page.mouse.move(width / 2, height / 2)
  await page.mouse.wheel({ deltaY: 900 })
  await wait(1500)
  assert.notEqual((await look()).goal, 0)
  await page.keyboard.press('l')
  await wait(1500)
  assert.equal((await look()).scroll, 0)
  step('L goes back to the album that sounds')
  await page.mouse.move(width / 2, height / 2)
  await page.mouse.wheel({ deltaY: 900 })
  await wait(1500)
  assert.notEqual((await look()).goal, 0)
  await page.mouse.click(12, 12)
  await wait(700)
  assert.notEqual((await look()).goal, 0, 'one click on nothing does nothing')
  await page.mouse.click(12, 12, { count: 2 })
  await wait(1500)
  assert.equal((await look()).scroll, 0)
  step('two clicks on nothing go there too')
  const before = await disc()
  await page.keyboard.press('Enter')
  await wait(700)
  const after = await disc()
  assert.ok((after.spin - before.spin + 2 * Math.PI) % (2 * Math.PI) < 1.4 && after.whirl > 1, 'coming close does not start the disc again')
  step('the disc goes on turning as the case comes close')
} finally {
  await close()
}
process.exit()
