// node web/tools/passage.mjs: the passage from the signature to the discs, on a window like a 4K television's. Times
// every frame from when the word goes back until the discs are in their places, and says what held the slow ones.
// DIST=<folder> measures another build. With SOFT=1 nothing is drawn: it tells only of the page's own work.
// --load=<n> keeps that many of the processor's threads busy meanwhile, as other programs do. --level=<n> draws at that one. --profile says which functions took the time. --phone: a telephone, with the processor held to a quarter.
import { Worker } from 'node:worker_threads'
import { SOFT, visit } from './visit.mjs'

const RUNS = Number(process.argv.find((a) => a.startsWith('--runs='))?.slice(7) ?? 3)
const PROFILE = process.argv.includes('--profile')
/** Draws at this level instead of the one the page finds. */
const LEVEL = process.argv.find((a) => a.startsWith('--level='))?.slice(8)
const LOAD = Number(process.argv.find((a) => a.startsWith('--load='))?.slice(7) ?? 0)
const PHONE = process.argv.includes('--phone')
const VIEW = { width: 1603, height: 859, deviceScaleFactor: 2.25 }
/** Milliseconds looked at after the discs begin to move. */
const AFTER = 2500

/** @typedef {{ t: number, what: string }} Mark */
/** @typedef {{ t: number, level: number, skins: number }} Frame */
async function pass() {
  const v = await visit({ screen: PHONE ? 'phone' : 'desk' })
  const { page } = v
  try {
    if (!PHONE) await page.setViewport(VIEW)
    await page.waitForSelector('#enter.ready', { timeout: 60000 })
    if (LEVEL) await page.evaluate(`window.cds.quality.limit(${Number(LEVEL)}), window.cds.fit()`)
    await v.wait(1500) // the size has been followed, and somebody reads the door
    await page.evaluate((soft) => {
      const w = /** @type {any} */ (window)
      if (soft) for (const draw of /** @type {const} */ (['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'blitFramebuffer'])) WebGL2RenderingContext.prototype[draw] = () => {}
      /** @type {Mark[]} */
      const marks = []
      /** @type {Frame[]} */
      const frames = []
      /** @type {any[]} */
      const long = []
      Object.assign(w, { passage: { marks, frames, long } })
      const mark = (/** @type {string} */ what) => marks.push({ t: performance.now(), what })
      const { cds } = w
      const { freeze, render } = cds
      cds.freeze = (/** @type {boolean} */ on) => {
        mark(on ? 'stops' : 'GO')
        freeze(on)
      }
      cds.render = (/** @type {any[]} */ ...how) => {
        const from = performance.now()
        render(...how)
        const ms = performance.now() - from
        if (ms > 8) mark(`a picture by hand, ${ms.toFixed(1)} ms`)
      }
      let was = document.body.className
      new MutationObserver(() => {
        if (document.body.className !== was) mark(`body "${was}" -> "${document.body.className}"`)
        was = document.body.className
      }).observe(document.body, { attributes: true })
      let level = cds.quality.level()
      const tick = (/** @type {number} */ t) => {
        const now = cds.quality.level()
        if (now !== level) mark(`level ${level} -> ${now}`)
        level = now
        frames.push({ t, level, skins: [...cds.skins.values()].filter((/** @type {any} */ s) => s.skin).length })
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
      new PerformanceObserver((list) => {
        for (const e of /** @type {any[]} */ (list.getEntries())) long.push({ t: e.startTime, ms: Math.round(e.duration), blocks: Math.round(e.blockingDuration), paint: Math.round(e.startTime + e.duration - e.renderStart), scripts: e.scripts.map((/** @type {any} */ s) => `${Math.round(s.duration)} ms ${s.invoker} ${s.sourceFunctionName}`) })
      }).observe({ type: 'long-animation-frame' })
    }, SOFT)
    const cdp = await page.createCDPSession()
    if (PHONE) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    if (PROFILE) {
      await cdp.send('Profiler.enable')
      await cdp.send('Profiler.setSamplingInterval', { interval: 200 })
      await cdp.send('Profiler.start')
    }
    await page.evaluate(`addEventListener('pointerdown', () => window.passage.marks.push({ t: performance.now(), what: 'the tap' }), true)`)
    await page.click('#enter')
    await page.waitForFunction(`window.passage.marks.some((m) => m.what === 'GO')`, { timeout: 60000 })
    await v.wait(AFTER)
    const got = /** @type {{ marks: Mark[], frames: Frame[], long: any[], origin: number }} */ (await page.evaluate('({ ...window.passage, origin: performance.now() })'))
    if (PROFILE) {
      const { profile } = await cdp.send('Profiler.stop')
      const go = /** @type {Mark} */ (got.marks.find((m) => m.what === 'GO')).t
      // The profile's clock ends now, as the page's does.
      const zero = profile.endTime / 1000 - got.origin
      /** @type {Map<number, any>} */
      const nodes = new Map(profile.nodes.map((n) => [n.id, n]))
      /** @type {Record<string, number>} */
      const own = {}
      let t = profile.startTime / 1000
      const deltas = profile.timeDeltas ?? []
      for (const [i, id] of (profile.samples ?? []).entries()) {
        t += deltas[i] / 1000
        if (t - zero < go - 1400 || t - zero > go + 1500) continue
        const f = nodes.get(id).callFrame
        if (/^\((idle|program|root)\)$/.test(f.functionName)) continue
        const key = `${f.functionName || '?'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber}`
        own[key] = (own[key] ?? 0) + (deltas[i + 1] ?? 0) / 1000
      }
      console.log(Object.entries(own).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, ms]) => `   ${ms.toFixed(1)} ms ${k}`).join('\n'))
    }
    if (v.errors.length) console.log(v.errors)
    return got
  } finally {
    await v.close()
  }
}

const at = (/** @type {number[]} */ all, /** @type {number} */ k) => all.toSorted((a, b) => a - b)[Math.min(all.length - 1, Math.floor(all.length * k))]
/** @type {Record<string, object>} */
const table = {}
const busy = Array.from({ length: LOAD }, () => new Worker('for (;;);', { eval: true }))
for (let run = 1; run <= RUNS; run++) {
  const { marks, frames, long } = await pass()
  const go = /** @type {Mark} */ (marks.find((m) => m.what === 'GO')).t
  const rel = (/** @type {number} */ t) => Math.round(t - go)
  const gaps = frames.slice(1).map((f, i) => ({ at: rel(f.t), ms: f.t - frames[i].t, skins: f.skins }))
  console.log(`-- ${run}, level ${frames[0].level} at the door, ${frames[frames.length - 1].level} in the end`)
  for (const m of marks) console.log(`   ${rel(m.t)} ${m.what}`)
  for (const g of gaps) if (g.at > -12000 && g.ms > 25) console.log(`   frame at ${g.at}: ${g.ms.toFixed(1)} ms (${g.skins} covers)`)
  for (const l of long) if (rel(l.t) > -12000) console.log(`   long at ${rel(l.t)}: ${JSON.stringify({ ...l, t: undefined })}`)
  for (const [name, from, to] of /** @type {[string, number, number][]} */ ([['the signature', rel(/** @type {Mark} */ (marks.find((m) => m.what === 'the tap')).t), -1990], ['word back, pieces fly', -1990, -600], ['pieces go', -600, 0], ['the discs come', 0, 1200], ['after', 1200, AFTER]])) {
    const some = gaps.filter((g) => g.at > from && g.at <= to).map((g) => g.ms)
    table[`${run} ${name}`] = { frames: some.length, middle: at(some, 0.5).toFixed(1), p95: at(some, 0.95).toFixed(1), worst: at(some, 1).toFixed(1), 'over 25 ms': some.filter((ms) => ms > 25).length }
  }
}
for (const one of busy) void one.terminate()
console.table(table)
process.exit()
