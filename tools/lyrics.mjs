// The lyrics as somebody uses them, in a hidden browser that sounds nothing, with words made up here.
//
//   node tools/lyrics.mjs [--gpu] [--size 1366x768]
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const { values } = parseArgs({ options: { gpu: { type: 'boolean' }, size: { type: 'string', default: '1366x768' } } })
const [width, height] = values.size.split('x').map(Number)
const step = (/** @type {string} */ text) => console.log(`ok  ${text}`)
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const NASTY = '<img src=x onerror="window.broken=1"><script>window.broken=1</script>'
const LINES = Array.from({ length: 60 }, (_, i) => (i % 5 === 4 ? '' : i === 2 ? NASTY : `A line made up for this, number ${i}`))
/** @type {Record<string, import('../server/library/lyrics.mjs').Lyrics | null>} */
const SONGS = { timed: { lines: LINES, times: LINES.map((_, i) => 2 + i * 3) }, plain: { lines: LINES, times: null }, none: null, huge: { lines: Array(2000).fill('word '.repeat(80).trim()), times: null } }

const { page, close } = await openPage({ width, height, gpu: Boolean(values.gpu), query: `light&sharp=0.2`, collection: /** @type {any} */ ({ ...pretendCollection(12), lyrics: async (/** @type {string} */ id) => SONGS[id] }) })
try {
  const is = (/** @type {string} */ what) => page.waitForFunction(what, { timeout: 25000 })
  /** A song begins, as far as the page knows. @param {string} name */
  const song = (name) => page.evaluate(async (name) => {
    const { cds } = /** @type {any} */ (window)
    Object.assign(cds.now, { playing: true, albumId: cds.albums[3].id, trackId: name })
    if (cds.state.chosen?.list) cds.state.chosen.list.tracks[0].id = name
    await cds.lyrics.follow(name)
    cds.wake()
  }, name)
  const at = (/** @type {number} */ s) => page.evaluate((s) => void (/** @type {any} */ (window).at = s, /** @type {any} */ (window).cds.wake()), s)
  const entry = () => page.evaluate(async () => {
    /** @type {HTMLElement} */ (document.querySelector('#more')).click()
    const e = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#menu .wide'))].find((b) => b.textContent === 'Lyrics')
    const seen = !e || e.hidden ? null : e.getAttribute('aria-pressed')
    const menu = /** @type {HTMLDialogElement} */ (document.querySelector('#menu'))
    menu.close()
    return seen
  })
  const ready = () => page.evaluate(() => {
    const seen = /** @type {any} */ (window)
    seen.at ??= 0
    seen.cds.player.position = () => ({ at: seen.at, of: 200 })
    seen.cds.freeze(false)
    const box = /** @type {HTMLElement} */ (document.querySelector('#lyrics'))
    const roll = /** @type {HTMLElement} */ (box.firstElementChild)
    /** What is read now: the brightest line, how far they have gone, how much of them there is and how they stand. */
    seen.read = () => {
      const c = seen.cds.state.chosen
      if (!c || c.words < 1 || !box.classList.contains('on')) return null
      const bright = [.../** @type {HTMLCollectionOf<HTMLElement>} */ (roll.children)].filter((p) => Number(p.style.opacity) > 0.95)
      return { lit: bright.length === 1 ? bright[0].textContent : null, place: (parseFloat(roll.style.translate.split(' ')[1]) / box.offsetWidth).toFixed(2), much: Number(box.style.opacity), stands: box.style.transform }
    }
  })
  await ready()
  await is('window.cds.shown()')

  await song('none')
  assert.equal(await entry(), null)
  await page.keyboard.press('t')
  await wait(400)
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).cds.state.chosen), null)
  step('a song with none: no entry in the menu, and the key does nothing')

  await song('timed')
  assert.equal(await entry(), 'false')
  const pose = () => page.evaluate(() => {
    const { position, quaternion, pivot } = /** @type {any} */ (window).cds.placed()[0]
    return [...position.toArray(), ...quaternion.toArray(), pivot].map((n) => Math.round(n * 1e4) / 1e4)
  })
  await page.evaluate(() => void /** @type {any} */ (window).cds.choose(3))
  await is('window.cds.state.chosen?.list && window.cds.state.since > 2')
  const alone = await pose()
  await page.keyboard.press('t')
  await is('window.read()')
  await at(9)
  await is(`window.read()?.lit === ${JSON.stringify(NASTY)}`)
  const first = await page.evaluate(() => /** @type {any} */ (window).read())
  assert.equal(await page.evaluate(() => document.querySelectorAll('#lyrics :is(img, script)').length + (/** @type {any} */ (window).broken ?? 0)), 0)
  assert.equal(await entry(), 'true')
  step('the key shows them beside their case; what a file says is only text')

  await at(147)
  await is(`window.read()?.lit && window.read().place !== ${JSON.stringify(first.place)}`)
  await at(9.5)
  await is(`window.read()?.place === ${JSON.stringify(first.place)} && window.read().lit === ${JSON.stringify(first.lit)}`)
  step('they follow the song, forward and back')

  const over = () => page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    const { x, y } = cds.stage.discAt(cds.placed()[0])
    const [cx, cy] = [((x + 1) / 2) * innerWidth, ((1 - y) / 2) * innerHeight]
    const menu = /** @type {HTMLElement} */ (document.querySelector('#more')).getBoundingClientRect()
    let reach = 0 // of the disc, to its left
    while (reach < innerWidth && cds.stage.onDisc(cds.placed()[0], cx - reach, cy)) reach++
    const lines = [.../** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('#lyrics p'))].filter((p) => Number(p.style.opacity) > 0).map((p) => p.getBoundingClientRect())
    const under = (/** @type {number} */ px, /** @type {number} */ py) => lines.some((r) => px > r.left && px < r.right && py > r.top && py < r.bottom)
    return { disc: under(cx - reach, cy), menu: under(menu.left, menu.bottom), reach, left: Math.min(...lines.map((r) => r.left)), lines: lines.length }
  })
  const rest = await over()
  assert.ok(rest.reach > 60 && rest.lines > 5 && rest.left > 0, JSON.stringify(rest))
  assert.deepEqual([rest.disc, rest.menu], [false, false])
  step('they are not over the disc nor the menu')

  /** @param {number} dx @param {number} [dy] */
  const drag = async (dx, dy = 0) => {
    await page.mouse.move(width * 0.3, height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(width * 0.3 + (dx * i) / 8, height / 2 + (dy * i) / 8)
    await wait(200) // it is let go still
    await page.mouse.up()
    await wait(300)
  }
  const read = () => page.evaluate(() => /** @type {any} */ (window).read())
  const turnTo = (/** @type {number} */ yaw) => page.evaluate((yaw) => {
    const { cds } = /** @type {any} */ (window)
    Object.assign(cds.state.chosen, { yaw, pitch: 0, dyaw: 0, dpitch: 0 })
    cds.render()
  }, yaw)
  await drag(-120)
  const turned = await read()
  assert.ok(turned.stands !== first.stands && turned.much > 0.95 && turned.place === first.place, JSON.stringify(turned))
  const { disc } = await over()
  assert.equal(disc, false)
  await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    cds.state.chosen.dyaw = 1.5
    cds.wake()
  })
  await wait(80)
  const [moving, then] = [await read(), (await wait(150), await read())]
  assert.ok(moving.stands !== then.stands, 'they go on with the case when the hand lets go')
  for (const [yaw, seen] of [[-1.2, true], [-0.8, true], [0.5, true], [1.4, false], [2.5, false], [-2.2, false], [Math.PI, false]]) {
    await turnTo(Number(yaw))
    const much = await page.evaluate(() => Number(/** @type {HTMLElement} */ (document.querySelector('#lyrics')).style.opacity))
    assert.equal(much > 0.9, seen, `turned ${yaw}: ${much}`)
    if (!seen) assert.ok(much < 0.05, `turned ${yaw}: ${much}`)
  }
  await turnTo(0)
  step('a drag over them turns the case and them together, they go on with it, and from behind they are gone')

  await song('plain')
  await is(`window.read() && !window.read().lit`)
  const top = await page.evaluate(() => /** @type {any} */ (window).read().place)
  await page.mouse.move(width / 4, height / 2)
  await page.mouse.wheel({ deltaY: 240 })
  await is(`window.read().place !== ${JSON.stringify(top)}`)
  const low = (await read()).place
  await drag(90, 60)
  assert.equal((await read()).place, low, 'a drag does not scroll them')
  await page.keyboard.press('PageUp')
  await is(`window.read().place === ${JSON.stringify(top)}`)
  step('without times they are all read, the wheel and the keys move them, and a drag only turns them')

  await turnTo(0)
  await song('none')
  await is('window.cds.state.chosen.reading === 0 && window.cds.state.chosen.words === 0')
  assert.deepEqual(await pose(), alone, 'without them the case is where it always was')
  assert.equal(await entry(), null)
  await song('timed')
  await is('window.read()')
  step('the next song has none: the case is as it always was; the one after has them: they are back')

  await page.keyboard.press('Enter') // the lid
  await is('window.cds.state.chosen.reading === 0 && window.cds.state.chosen.open === 1 && window.cds.state.chosen.words === 0')
  await page.keyboard.press('Enter')
  await is('window.read() && window.cds.state.chosen.open === 0')
  step('the lid opens where they were, and they are back when it shuts')

  await page.keyboard.press('Escape')
  await is('!window.cds.state.chosen && !document.querySelector("#lyrics").classList.contains("on")')
  await page.reload()
  await page.waitForFunction('window.cds?.shown()', { timeout: 60000 })
  await ready()
  await song('timed')
  await page.evaluate(() => void /** @type {any} */ (window).cds.choose(3))
  await is('window.read()')
  await page.keyboard.press('t')
  await is('window.cds.state.chosen.reading === 0')
  assert.deepEqual(await pose(), alone)
  assert.equal(await page.evaluate(() => localStorage.getItem('lyrics')), 'off')
  step('the choice is kept for another day, and hidden they leave the case as it was')

  await song('huge')
  const began = Date.now()
  await page.keyboard.press('t')
  await is('window.read()')
  step(`2000 lines of 400 letters are there ${Math.round((Date.now() - began) / 100) / 10} s later`)
} finally {
  await close()
}
process.exit()
