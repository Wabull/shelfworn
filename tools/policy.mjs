// With the page's policy on, as everybody has it: covers, sound and what listens to it all work, nothing the
// page needs is stopped, and what is not its own is.
//
//   node tools/policy.mjs
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { stat } from 'node:fs/promises'
import { openPage } from './browser.mjs'
import { JPEG } from './made.mjs'

const TONE = fileURLToPath(new URL('../test/tone.flac', import.meta.url))
const tracks = Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, title: `Track ${i}`, seconds: 0.7 }))
const collection = {
  albums: [{ id: 'a', title: 'One', artist: 'Nobody', year: 2000, tracks: tracks.length, hasCover: true }],
  cover: async () => ({ bytes: JPEG, type: 'image/jpeg' }),
  tracks: () => tracks,
  audio: async () => ({ path: TONE, size: (await stat(TONE)).size, missing: null })
}

await Promise.all(['', 'the-pc.example.ts.net'].map(async (outside) => {
  const { page, close } = await openPage({ width: 500, height: 400, gpu: false, collection, query: 'light&sharp=0.3', ...(outside ? { outside } : {}) })
  const where = outside ? 'a telephone' : 'this PC'
  /** @type {string[]} */
  const refused = []
  page.on('console', (m) => /Content Security Policy/i.test(m.text()) && refused.push(m.text()))
  try {
    await page.reload()
    await page.waitForFunction(() => /** @type {any} */ (window).cds?.ready(), { timeout: 40000 })
    await page.waitForFunction(() => [.../** @type {any} */ (window).cds.skins.values()].every((s) => s.skin && !s.skin.blind), { timeout: 20000 })
    await page.evaluate(() => /** @type {any} */ (window).cds.player.play('a'))
    await page.waitForFunction(() => /** @type {any} */ (window).cds.now.playing && Number(/** @type {any} */ (window).cds.now.trackId.slice(1)) >= 2, { timeout: 20000 })
    if (outside) assert.match(await page.evaluate(() => navigator.mediaSession.metadata?.title ?? ''), /^Track \d+$/)
    assert.deepEqual(refused, [], 'something of the page was stopped')
    console.log(`ok  ${where}: the cover is drawn and one track follows another${outside ? ', with its name for the telephone' : ''}`)

    const tried = await page.evaluate(async () => {
      const script = (/** @type {(s: HTMLScriptElement) => void} */ set) => new Promise((resolve) => {
        const s = document.createElement('script')
        Object.assign(window, { ran: false })
        s.onload = s.onerror = () => resolve(/** @type {any} */ (window).ran)
        set(s)
        document.head.append(s)
        setTimeout(() => resolve(/** @type {any} */ (window).ran), 300)
      })
      const code = 'window.ran = true'
      return {
        written: await script((s) => (s.textContent = code)),
        made: await script((s) => (s.src = URL.createObjectURL(new Blob([code], { type: 'text/javascript' })))),
        data: await script((s) => (s.src = `data:text/javascript,${code}`)),
        away: await fetch('http://127.0.0.1:9/').then(() => 'asked', (e) => String(e)).then(() => new Promise((resolve) => setTimeout(resolve, 100)))
      }
    })
    assert.deepEqual([tried.written, tried.made, tried.data], [false, false, false])
    assert.ok(refused.length >= 4, refused.join('\n'))
    console.log(`ok  ${where}: a script from anywhere else does not run, and nobody else is asked`)
  } finally {
    await close()
  }
}))
process.exit()
