// What a person feels: the wheel turned fast in every view, one view after another before the last has
// settled, a case opened, and the row run through. Each picture is timed, and a late one says what
// the page was doing. It fails when the card or the processor goes past its part of a picture's time.
//
//   node tools/smooth.mjs [--screen 4K|1080p] [--scene zoom] [--why] [--light] [--integrated]     needs the card
//
// --light draws the simpler way telephones get; --integrated uses the processor's own graphics, if there are any.
import { parseArgs } from 'node:util'
import { openPage } from './browser.mjs'
import { driverErrors, watchCard } from './card.mjs'

const { values } = parseArgs({ options: { screen: { type: 'string', default: '4K' }, scene: { type: 'string' }, why: { type: 'boolean' }, light: { type: 'boolean' }, integrated: { type: 'boolean' }, n: { type: 'string', default: 'all' } } })
const SCREENS = { '1080p': { width: 1536, height: 864, scale: 1.25 }, '4K': { width: 1280, height: 720, scale: 3 } }
/** Sixty pictures a second are 16.7 ms each: the card keeps almost four for the other programs. The processor works at the same time. */
const BUDGET = { card: 13, processor: 6, worst: 50, slow: 50, mean: 60 }

const began = new Date()
const { page, close, pid } = await openPage({ ...SCREENS[/** @type {keyof typeof SCREENS} */ (values.screen)], gpu: values.integrated ? 'integrated' : true, query: `n=${values.n}${values.light ? '&light' : ''}`, more: ['--enable-webgl-developer-extensions', '--enable-privileged-webgl-extension'] })
const watch = watchCard(pid)
/** @type {string[]} */
const bad = []
try {
  await page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    const gl = cds.stage.renderer.getContext()
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    /** @type {{ at: number, what: string, ms: number }[]} */
    const did = []
    for (const what of ['texImage2D', 'texSubImage2D', 'texStorage2D', 'generateMipmap', 'linkProgram', 'getProgramParameter', 'renderbufferStorageMultisample', 'getError', 'deleteTexture']) {
      const was = gl[what].bind(gl)
      gl[what] = (/** @type {any[]} */ ...a) => {
        const at = performance.now()
        const out = was(...a)
        did.push({ at, what, ms: performance.now() - at })
        return out
      }
    }
    /** @type {{ at: number, cpu: number, card: number, query: any }[]} */
    const pictures = []
    const draw = cds.stage.draw
    let quiet = false
    cds.stage.draw = (/** @type {any[]} */ ...a) => {
      const query = !quiet && timer ? gl.createQuery() : null
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
      draw(...a)
      if (query) gl.endQuery(timer.TIME_ELAPSED_EXT)
      pictures.push({ at: performance.now(), cpu: 0, card: 0, query })
    }
    // The whole of the page's work for a picture, not only the drawing.
    const ask = window.requestAnimationFrame.bind(window)
    /** @type {number[]} */
    const work = []
    window.requestAnimationFrame = (then) => ask((t) => {
      const from = performance.now()
      then(t)
      work.push(performance.now() - from)
    })
    const read = () => {
      for (const p of pictures) if (p.query && gl.getQueryParameter(p.query, gl.QUERY_RESULT_AVAILABLE)) {
        p.card = gl.getQueryParameter(p.query, gl.QUERY_RESULT) / 1e6
        gl.deleteQuery(p.query)
        p.query = null
      }
    }
    Object.assign(window, { bench: { did, pictures, work, read, timer: Boolean(timer), hush: (/** @type {boolean} */ v) => (quiet = v) } })
    cds.freeze(false)
  })
  console.log(`    ${await page.evaluate(() => {
    const gl = /** @type {any} */ (window).cds.stage.renderer.getContext()
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  })}`)
  const opening = await page.evaluate(async () => {
    const { cds } = /** @type {any} */ (window)
    while (!cds.ready()) await new Promise((resolve) => setTimeout(resolve, 20))
    return performance.now()
  })
  // On a screen of 60 a second the card has time to spare and slows its clock to save power: its times then say nothing.
  const pace = await page.evaluate(async () => {
    const next = () => /** @type {Promise<number>} */ (new Promise(requestAnimationFrame))
    const from = await next()
    for (let i = 0; i < 29; i++) await next()
    return 30000 / ((await next()) - from)
  })
  const unhurried = pace < 100
  if (unhurried) console.log(`    the screen shows ${Math.round(pace)} a second: the card slows its clock, so its times are not judged`)
  console.log(`    ${values.screen}: all ready after ${Math.round(opening)} ms`)
  const views = await page.$$eval('#views button', (all) => all.map((b) => /** @type {HTMLElement} */ (b).dataset.view ?? ''))
  const scenes = [...views.map((v) => `zoom ${v}`), 'views', 'open', ...views.map((v) => `run ${v}`)]
  /** A picture late once can be any program's doing: the scene is seen again, and what is ours comes back. */
  const again = new Set()
  for (const scene of scenes) {
    if (values.scene && !scene.startsWith(values.scene)) continue
    const r = await page.evaluate(async (scene, views) => {
      const { cds, bench } = /** @type {any} */ (window)
      const wait = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const [what, view] = scene.split(' ')
      cds.still({ view: view ?? 'skewed', since: 99, scroll: 0, goal: 0 })
      cds.wake()
      await wait(700)
      const canvas = document.getElementById('stage')
      const wheel = (/** @type {number} */ y) => canvas?.dispatchEvent(new WheelEvent('wheel', { deltaY: y, ctrlKey: true, clientX: innerWidth * 0.55, clientY: innerHeight * 0.45, bubbles: true, cancelable: true }))
      cds.frames.length = bench.did.length = bench.pictures.length = bench.work.length = 0
      /** @type {number[]} */
      const late = []
      const start = performance.now()
      let last = start
      let go = true
      /** @type {{ from: number, ms: number, level: number, when: string }[]} */
      const gaps = []
      const tick = () => {
        const t = performance.now()
        late.push(t - last)
        if (t - last > 20) gaps.push({ from: last, ms: t - last, level: cds.quality.level(), when: `${Math.round(last - start)} ms in${cds.state.chosen ? `, a case out, its lid ${cds.state.chosen.open.toFixed(2)} open, list ${cds.state.chosen.list ? 'printed' : 'to come'}` : ''}` })
        last = t
        if (go) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      const z0 = cds.zoom.z
      let most = z0
      if (what === 'zoom') {
        // In, and out, and in again, as with a hurried wheel.
        for (const way of [-1, 1, -1, 1]) {
          for (let i = 0; i < 9; i++) {
            wheel(way * 100)
            await wait(35)
          }
          await wait(350)
          most = Math.max(most, cds.zoom.z)
        }
      } else if (what === 'views') {
        for (let i = 0; i < 18; i++) {
          cds.show(views[(i * 5) % views.length])
          await wait(i % 3 ? 160 : 420)
        }
      } else if (what === 'open') {
        for (let i = 0; i < 3; i++) {
          cds.choose(i + 1)
          await wait(650)
          cds.toggleLid()
          await wait(700)
          cds.leave()
          await wait(350)
        }
      } else {
        for (let i = 0; i < 26; i++) {
          cds.state.goal += 1
          cds.wake()
          await wait(90)
        }
      }
      go = false
      await wait(350)
      bench.read()
      const card = bench.pictures.filter((/** @type {any} */ p) => p.card > 0).map((/** @type {any} */ p) => p.card)
      return {
        late: late.slice(1), card, work: [...bench.work], gaps: gaps.map((g) => ({ ...g, did: bench.did.filter((/** @type {any} */ d) => d.at >= g.from - 20 && d.at <= g.from + g.ms) })),
        level: cds.quality.level(), drawn: [cds.stage.size.x, cds.stage.size.y], most, uploads: bench.did.filter((/** @type {any} */ d) => d.what.startsWith('tex')).length
      }
    }, scene, views)
    const at = (/** @type {number[]} */ list, /** @type {number} */ part) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))] ?? 0
    const worst = [...r.late].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(r.late.length / 100)))
    const slow = 1000 / (worst.reduce((a, b) => a + b, 0) / worst.length)
    const mean = 1000 / (r.late.reduce((a, b) => a + b, 0) / r.late.length)
    const [card, cpu] = [at(r.card, 0.95), at(r.work, 0.95)]
    const good = (unhurried || card <= BUDGET.card) && cpu <= BUDGET.processor && worst[0] <= BUDGET.worst && slow >= BUDGET.slow * 0.97 && mean >= Math.min(BUDGET.mean, pace) * 0.97
    if (!good && (again.has(scene) || worst[0] > BUDGET.worst)) bad.push(scene)
    else if (!good) {
      again.add(scene)
      scenes.push(scene)
    }
    console.log(`${good ? 'ok ' : again.has(scene) && !bad.includes(scene) ? '?? ' : 'BAD'} ${scene.padEnd(12)} ${mean.toFixed(0).padStart(4)} fps, worst 1% ${slow.toFixed(0).padStart(4)}, longest ${worst[0].toFixed(0).padStart(4)} ms; card ${at(r.card, 0.5).toFixed(1)} ms, 95% ${card.toFixed(1)}, most ${at(r.card, 1).toFixed(1)}; processor 95% ${cpu.toFixed(1)}, most ${at(r.work, 1).toFixed(1)}; ${r.late.length} pictures, ${r.gaps.length} late, level ${r.level}, ${r.drawn.join('x')}${scene.startsWith('zoom') ? `, zoom ${r.most.toFixed(1)}` : ''}`)
    if (values.why) for (const g of r.gaps.sort((a, b) => b.ms - a.ms).slice(0, 4)) {
      /** @type {Record<string, [number, number]>} */
      const sum = {}
      for (const d of g.did) sum[d.what] = [(sum[d.what]?.[0] ?? 0) + 1, (sum[d.what]?.[1] ?? 0) + d.ms]
      console.log(`      ${g.ms.toFixed(0)} ms at level ${g.level}, ${g.when}: ${Object.entries(sum).map(([k, [n, ms]]) => `${k} x${n} ${ms.toFixed(1)} ms`).join(', ') || 'nothing but drawing'}`)
    }
  }
  console.log(`    the whole card, with everyone's: ${watch.seen.most} MB at most`)
} finally {
  watch.stop()
  await close()
}
const errors = driverErrors(began)
if (errors) bad.push(`${errors} errors written down by the card's driver`)
console.log(bad.length ? `NOT SMOOTH: ${bad.join('; ')}` : 'smooth, and the driver has no complaint')
process.exit(bad.length ? 1 : 0)
