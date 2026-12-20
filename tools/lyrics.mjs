// The lyrics as somebody uses them, in a hidden browser that sounds nothing: both looks, with words made up here.
//
//   node tools/lyrics.mjs booklet|words [--gpu] [--size 1366x768]
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { pretendCollection } from './pretend.mjs'

const { values, positionals: [look = 'words'] } = parseArgs({ allowPositionals: true, options: { gpu: { type: 'boolean' }, size: { type: 'string', default: '1366x768' } } })
const [width, height] = values.size.split('x').map(Number)
const step = (/** @type {string} */ text) => console.log(`ok  ${look}: ${text}`)
const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
const NASTY = '<img src=x onerror="window.broken=1"><script>window.broken=1</script>'
const LINES = Array.from({ length: 60 }, (_, i) => (i % 5 === 4 ? '' : i === 2 ? NASTY : `A line made up for this, number ${i}`))
/** @type {Record<string, import('../server/library/lyrics.mjs').Lyrics | null>} */
const SONGS = { timed: { lines: LINES, times: LINES.map((_, i) => 2 + i * 3) }, plain: { lines: LINES, times: null }, none: null, huge: { lines: Array(2000).fill('word '.repeat(80).trim()), times: null } }

const { page, close } = await openPage({ width, height, gpu: Boolean(values.gpu), query: `light&sharp=0.2&lyrics=${look}`, collection: /** @type {any} */ ({ ...pretendCollection(12), lyrics: async (/** @type {string} */ id) => SONGS[id] }) })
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
  await page.evaluate(() => {
    const seen = /** @type {any} */ (window)
    seen.at = 0
    seen.cds.player.position = () => ({ at: seen.at, of: 200 })
    seen.cds.freeze(false)
    /** What is read now: the line that is lit, and the page or how far it has gone. */
    seen.read = () => {
      const c = seen.cds.state.chosen
      if (!c || c.reading < 1) return null
      if (c.book) {
        const { lit, under, leaf, turned } = c.book.now()
        return { lit: lit[0].amount > 0.9 ? lit[0] : null, place: turned >= 1 ? under?.id : turned > 0 ? null : leaf?.id }
      }
      const [box, roll] = [document.querySelector('#lyrics'), /** @type {HTMLElement} */ (document.querySelector('#lyrics > div'))]
      return box?.classList.contains('on') ? { lit: roll.querySelector('.on')?.textContent ?? null, place: roll.style.translate } : null
    }
  })
  await is('window.cds.shown()')

  await song('none')
  assert.equal(await entry(), null)
  await page.keyboard.press('t')
  await wait(400)
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).cds.state.chosen), null)
  step('a song with none: no entry in the menu, and the key does nothing')

  await song('timed')
  assert.equal(await entry(), 'false')
  await page.keyboard.press('t')
  await is(`window.cds.state.chosen?.list`)
  await song('timed') // its list has made-up names: the first is this one
  await is('window.read()')
  await at(9)
  await is('window.read()?.lit')
  const first = await page.evaluate(() => /** @type {any} */ (window).read())
  if (look === 'words') assert.equal(first.lit, NASTY)
  assert.equal(await page.evaluate(() => document.querySelectorAll('#lyrics :is(img, script)').length + (/** @type {any} */ (window).broken ?? 0)), 0)
  assert.equal(await entry(), 'true')
  step('the key brings the case that sounds, with its words; what a file says is only text')

  await at(147)
  await is(`window.read()?.lit && window.read().place && window.read().place !== ${JSON.stringify(first.place)}`)
  await at(9.5)
  await is(`window.read()?.place === ${JSON.stringify(first.place)} && JSON.stringify(window.read().lit) === ${JSON.stringify(JSON.stringify(first.lit))}`)
  step('they follow the song, forward and back')

  const over = await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    const { x, y } = cds.stage.discAt(cds.placed()[0])
    const [cx, cy] = [((x + 1) / 2) * innerWidth, ((1 - y) / 2) * innerHeight]
    const menu = /** @type {HTMLElement} */ (document.querySelector('#more')).getBoundingClientRect()
    const low = /** @type {HTMLElement} */ (document.querySelector('#close-up')).getBoundingClientRect()
    let reach = 0 // of the disc, to its left
    while (cds.stage.onDisc(cds.placed()[0], cx - reach, cy)) reach++
    const words = document.querySelector('#lyrics')?.getBoundingClientRect()
    const under = (/** @type {number} */ px, /** @type {number} */ py) => (cds.state.chosen.book ? cds.stage.onBooklet(px, py) !== null : Boolean(words && px > words.left && px < words.right && py > words.top && py < words.bottom))
    return { disc: under(cx - reach, cy), menu: under(menu.left, menu.bottom), low: under(low.left, low.top + 4) && under(low.left, low.bottom), reach }
  })
  assert.ok(over.reach > 60, JSON.stringify(over))
  assert.deepEqual([over.disc, over.menu], [false, false], JSON.stringify(over))
  step('they are not over the disc nor the menu')

  await song('plain')
  await is(look === 'words' ? `window.read() && !document.querySelector('#lyrics .timed')` : `window.read()?.place && window.read().place !== ${JSON.stringify(first.place)}`)
  await wait(1200)
  const top = await page.evaluate(() => /** @type {any} */ (window).read()?.place)
  await page.mouse.move(width / 4, height / 2)
  await page.mouse.wheel({ deltaY: 240 })
  await is(`window.read()?.place && window.read().place !== ${JSON.stringify(top)}`)
  await page.keyboard.press('PageUp')
  await is(`window.read()?.place === ${JSON.stringify(top)}`) // the wheel moved them less than that key does
  assert.equal(await page.evaluate(() => /** @type {any} */ (window).read()?.lit), null)
  step('without times no line is lit, and the person moves them')

  await song('none')
  await is('window.cds.state.chosen.reading === 0')
  assert.equal(await entry(), null)
  await song('timed')
  await is('window.read()')
  step('the next song has none: they go; the one after has them: they are back')

  await page.keyboard.press('Escape')
  await is('window.cds.state.chosen?.reading === 0')
  assert.equal(await page.evaluate(() => document.querySelector('#lyrics')?.classList.contains('on')), false)
  await page.keyboard.press('t')
  await is('window.read()')
  await page.keyboard.press('Enter') // the lid: it opens, or it closes once the booklet is in
  await is(`window.cds.state.chosen.reading === 0 && window.cds.state.chosen.open === ${look === 'words' ? 1 : 0}`)
  step('Escape puts them away, and so does the lid')

  await song('huge')
  await page.keyboard.press('t')
  const began = Date.now()
  await is('window.read()')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await is('!window.cds.state.chosen')
  step(`2000 lines of 400 letters are there ${Math.round((Date.now() - began) / 100) / 10} s later, and go`)
} finally {
  await close()
}
process.exit()
