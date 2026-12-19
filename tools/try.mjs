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

  // The buttons are not there until the mouse moves.
  await page.mouse.move(width / 2, height / 2)
  await page.mouse.move(width / 2 + 40, height / 2, { steps: 4 })
  for (const view of ['wave', 'shelf', 'arc', 'crate', 'floor', 'skewed']) {
    await page.click(`[data-view=${view}]`)
    await wait(260)
    await picture(`to-${view}`)
    await wait(1100)
    assert.equal((await look()).view, view)
  }
  step('the buttons change the view')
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

  const zoomed = () => page.evaluate(() => ({ .../** @type {any} */ (window).cds.zoom, near: [.../** @type {any} */ (window).cds.near.values()].filter((n) => n.skin).length, ratio: devicePixelRatio }))
  // A spot of the case in front: where it is on the page before and after.
  const spot = { x: width * 0.62, y: height * 0.4 }
  const inCase = (/** @type {{ x: number, y: number }} */ at) => page.evaluate(({ x, y }) => {
    const { z, x: mx, y: my } = /** @type {any} */ (window).cds.zoom
    return [((x / innerWidth) * 2 - 1 - mx) / z, (1 - (y / innerHeight) * 2 - my) / z]
  }, at)
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.002, `${a} and ${b}`)
  await page.mouse.move(spot.x, spot.y)
  const held = await inCase(spot)
  await page.keyboard.down('Control')
  for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: -100 })
  await page.keyboard.up('Control')
  await wait(120)
  same(await inCase(spot), held) // on the way too, not only at the end
  await wait(1800)
  const closer = await zoomed()
  assert.ok(closer.z > 1.5 && closer.near > 0 && closer.ratio === 1, JSON.stringify(closer))
  same(await inCase(spot), held)
  assert.equal((await look()).scroll, 0)
  await picture('zoom')
  step('Ctrl and the wheel zoom about the pointer, and bring finer pictures')
  await page.mouse.down()
  await page.mouse.move(spot.x - 120, spot.y + 60, { steps: 6 })
  await page.mouse.up()
  await wait(300)
  same(await inCase({ x: spot.x - 120, y: spot.y + 60 }), held)
  assert.equal((await look()).scroll, 0)
  step('zoomed, a drag moves the picture with the hand')
  await page.keyboard.press('Escape')
  await wait(1600)
  const normal = await zoomed()
  assert.deepEqual([normal.z, normal.x, normal.y, normal.near], [1, 0, 0, 0])
  step('Escape goes back to the normal size, and the finer pictures are let go')
  const before = await disc()
  await page.keyboard.press('Enter')
  await wait(700)
  const after = await disc()
  assert.ok((after.spin - before.spin + 2 * Math.PI) % (2 * Math.PI) < 1.4 && after.whirl > 1, 'coming close does not start the disc again')
  step('the disc goes on turning as the case comes close')

  // Closer, with the case open: what carries the picture does not turn the case, and the other way round.
  await page.keyboard.press('Enter')
  await wait(1300)
  const both = () => page.evaluate(() => {
    const { zoom, state, sound, stage, placed } = /** @type {any} */ (window).cds
    const { yaw, pitch, dyaw, dpitch, open, opening } = state.chosen
    return { x: zoom.x, y: zoom.y, toX: zoom.toX, toY: zoom.toY, z: zoom.z, case: [yaw, pitch, dyaw, dpitch], open, opening, level: sound.level, extent: stage.extent(placed()), cursor: getComputedStyle(/** @type {Element} */ (document.getElementById('stage'))).cursor }
  })
  const centre = { x: width / 2, y: height / 2 }
  await page.mouse.move(centre.x, centre.y)
  await page.keyboard.down('Control')
  await page.mouse.down()
  await page.mouse.move(centre.x + 90, centre.y, { steps: 4 })
  await page.mouse.up()
  let b = await both()
  assert.deepEqual([b.x, b.y, ...b.case], [0, 0, 0, 0, 0, 0], 'at the normal size there is nowhere to go')
  await page.mouse.move(centre.x, centre.y)
  for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: -100 })
  await wait(1500)
  const start = await both()
  assert.ok(start.z > 2 && start.open === 1)
  assert.equal(start.cursor, 'grab')
  await page.mouse.down()
  await page.mouse.move(centre.x + 100, centre.y + 40, { steps: 5 })
  b = await both()
  assert.equal(b.cursor, 'grabbing')
  const nearTo = (/** @type {number} */ p, /** @type {number} */ q, /** @type {string} */ what) => assert.ok(Math.abs(p - q) < 0.002, `${what}: ${p} and ${q}`)
  nearTo(b.x - start.x, 200 / width, 'under the hand, at once')
  nearTo(b.y - start.y, -80 / height, 'and down')
  await page.keyboard.up('Control')
  await page.mouse.move(centre.x + 60, centre.y + 40, { steps: 4 })
  b = await both()
  nearTo(b.x - start.x, 120 / width, 'letting go of Ctrl half way changes nothing')
  await page.mouse.up()
  await wait(300)
  const after2 = await both()
  assert.deepEqual([...after2.case, after2.opening], [0, 0, 0, 0, true], 'the case has not turned')
  nearTo(after2.x, b.x, 'and the picture stays')
  await page.keyboard.down('Control')
  await page.mouse.click(centre.x, centre.y)
  await page.keyboard.up('Control')
  await wait(200)
  assert.deepEqual([(await both()).opening, (await look()).now.playing], [true, true], 'Ctrl and a click do nothing')
  step('closer, Ctrl and drag move the picture under the hand, and the case neither turns nor shuts')

  await page.mouse.move(centre.x, centre.y)
  await page.mouse.down({ button: 'middle' })
  for (let i = 0; i < 4; i++) await page.mouse.move(centre.x + (i % 2 ? 0 : 600), centre.y + (i % 2 ? 0 : 400))
  await page.mouse.move(centre.x + 640, centre.y + 430)
  await page.mouse.up({ button: 'middle' })
  for (const [key, axis] of /** @type {const} */ ([['ArrowLeft', 0], ['ArrowUp', 1], ['ArrowRight', 0], ['ArrowDown', 1]])) {
    await page.keyboard.down('Control')
    for (let i = 0; i < 30; i++) await page.keyboard.press(key)
    await page.keyboard.up('Control')
    await wait(900)
    b = await both()
    const middle = [-b.x / b.z, -b.y / b.z][axis]
    const [from, to] = [b.extent[axis], b.extent[axis + 2]]
    assert.ok(middle >= from - 0.01 && middle <= to + 0.01, `${key}: the middle, ${middle}, is off the case, ${from} to ${to}`)
    const end = axis ? (key === 'ArrowUp' ? to : from) : key === 'ArrowRight' ? to : from
    assert.ok(Math.abs(middle - end) < 0.02 || Math.abs(Math.abs(middle) - (1 - 1 / b.z)) < 0.02, `${key} goes to the end: ${middle} of ${end}`)
    if (key === 'ArrowLeft') await picture('moved')
  }
  assert.deepEqual(b.case, [0, 0, 0, 0])
  step('the middle button and Ctrl with the arrows move it too, and the disc is never lost')

  const rested = await both()
  for (let i = 0; i < 5; i++) await page.mouse.wheel({ deltaX: 3, deltaY: -14 })
  await wait(100)
  b = await both()
  assert.ok(b.y < rested.y - 0.1, 'up, where the fingers go')
  assert.equal(b.level, rested.level)
  step('two fingers move it, and the volume stays')
  await page.keyboard.press('Escape')
  await wait(1500)
  const onDisc = { x: width * 0.72, y: height * 0.38 }
  await page.mouse.move(onDisc.x, onDisc.y)
  await page.keyboard.down('Control')
  for (let i = 0; i < 4; i++) await page.mouse.wheel({ deltaY: -100 })
  await page.mouse.down()
  await page.mouse.move(onDisc.x - 120, onDisc.y + 40, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.up('Control')
  await wait(1500)
  const looked = () => page.evaluate(() => /** @type {any} */ (window).cds.stage.lookedAt(/** @type {any} */ (window).cds.placed()[0]))
  const was = await looked()
  await page.mouse.down()
  await page.mouse.move(centre.x + 130, centre.y + 30, { steps: 8 })
  await page.mouse.up()
  await wait(2200)
  const is = await looked()
  b = await both()
  assert.ok(Math.abs(b.case[0]) > 0.3, 'it turned')
  assert.ok(Math.hypot(is[0] - was[0], is[1] - was[1]) < 0.4, `what was in the middle still is: ${was} and ${is}`)
  step('closer, a drag turns the case about what is being looked at')
  await page.keyboard.press('Escape')
  await wait(1500)
  b = await both()
  assert.deepEqual([b.z, b.x, b.y, b.open], [1, 0, 0, 1])
  step('Escape goes back to the middle, with the case still open')

  await page.keyboard.press('Escape')
  await wait(500)
  await page.keyboard.press('6')
  await wait(1800)
  const { goal } = await look()
  await page.mouse.move(width / 2, height * 0.3)
  await page.mouse.down()
  await page.mouse.move(width / 2 + 360, height * 0.3 + 300, { steps: 12 })
  await page.mouse.up()
  await wait(1600)
  s = await look()
  assert.deepEqual([s.goal - goal, s.scroll - goal, await page.evaluate(() => /** @type {any} */ (window).cds.state.side)], [-8, -8, 0], 'the row above, and one to the left')
  assert.ok(await page.evaluate(() => /** @type {any} */ (window).cds.stage.drawn()) < 24, 'the cases off the picture are not drawn')
  await picture('floor')
  step('in Floor a drag goes both ways, and settles on a case')
  await page.click('[data-view=floor]')
  await wait(200)
  await picture('order')
  assert.deepEqual([await page.evaluate(() => /** @type {any} */ (window).cds.rows.by()), (await look()).view], ['album', 'floor'])
  step('a click on the view that is on changes the order')
  await wait(1500)
  await page.keyboard.press('h')
  await page.click('[data-view=shelf]')
  await wait(1800)
  const guide = await page.evaluate(() => {
    const { guides, state, rows } = /** @type {any} */ (window).cds
    const g = [...guides.shown.values()].filter((g) => g.e.classList.contains('on') && g.slot !== state.goal)[0]
    const { x, y, width, height } = g.e.getBoundingClientRect()
    return { slot: g.slot, says: g.e.textContent, title: rows.album(g.slot).title, at: [x + width / 2, y + height / 2] }
  })
  await page.mouse.click(guide.at[0], guide.at[1])
  await wait(1300)
  assert.deepEqual([(await look()).scroll, (await look()).chosen], [guide.slot, null])
  await picture('guides')
  step('a click on a letter goes to its first disc')
} finally {
  await close()
}
process.exit()
