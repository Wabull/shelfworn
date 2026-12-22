// The published 0.1.0 and the candidate, only on an expendable CI runner.
import assert from 'node:assert/strict'
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { openProgram } from './app.mjs'
import { flacFile, JPEG } from './made.mjs'

assert.equal(process.env.GITHUB_ACTIONS, 'true', 'only on the disposable GitHub Actions runner')
assert.ok(process.env.LOCALAPPDATA && process.env.RUNNER_TEMP)
const [program, phase] = process.argv.slice(2)
assert.ok(program && ['before', 'after', 'offline', 'missing'].includes(phase))
const data = join(process.env.LOCALAPPDATA, 'Shelfworn')
const music = join(process.env.RUNNER_TEMP, 'shelfworn-upgrade-music')
const snapshot = join(process.env.RUNNER_TEMP, 'shelfworn-upgrade.json')
const shots = join(process.env.RUNNER_TEMP, 'shelfworn-upgrade-shots')
if (phase === 'before') {
  await mkdir(join(music, 'Album'), { recursive: true })
  await writeFile(join(music, 'Album', 'track.flac'), flacFile({ artist: 'Upgrade Artist', album: 'Upgrade Album', number: 1 }))
  await symlink(join(music, 'Album'), join(music, 'Album alias'), 'junction')
}
if (phase === 'offline' || phase === 'missing') {
  const settingsPath = join(data, 'settings.json')
  const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
  if (phase === 'offline') settings.online = false
  else delete settings.online
  await writeFile(settingsPath, JSON.stringify(settings))
}
const app = await openProgram({ program, flags: ['--disable-gpu', '--enable-unsafe-swiftshader'] })
/** @type {{ id: string, track: string, settings: any, files: any[] } | null} */
let previous = null
try {
  const { page } = app
  const config = await page.evaluate(async () => (await fetch('/api/config')).json())
  assert.equal(config.about.version, phase === 'before' ? '0.1.0' : '0.2.0')
  if (phase === 'before') {
    await page.evaluate(async (folder) => {
      /** @param {string} path @param {object} body */
      const post = async (path, body) => {
        const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        if (!response.ok) throw new Error(`${path}: ${response.status}`)
      }
      await post('/api/library/online', { on: false })
      await post('/api/library/folders', { folders: [folder] })
      localStorage.setItem('volume', '0.375')
      localStorage.setItem('language', 'en')
    }, music)
  }
  if (phase === 'after') {
    await page.waitForSelector('#lookup-consent[open]', { timeout: 30000 })
    assert.match(await page.$eval('#lookup-consent-title', (e) => e.textContent ?? ''), /online/i)
    const pending = await page.evaluate(async () => (await (await fetch('/api/library', { method: 'POST', body: '{}' })).json()))
    assert.equal(pending.online, false)
    assert.equal(pending.needsOnlineConsent, true)
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: join(shots, 'english.png') })
    await page.focus('#lookup-no')
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lookup-yes', 'keyboard reaches both choices')
    await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), page.evaluate(() => { localStorage.setItem('language', 'es'); location.reload() })])
    await page.waitForSelector('#lookup-consent[open]', { timeout: 30000 })
    assert.match(await page.$eval('#lookup-consent-title', (e) => e.textContent ?? ''), /internet/i)
    await page.screenshot({ path: join(shots, 'espanol.png') })
    await (await page.createCDPSession()).send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await page.evaluate(() => {
      const w = /** @type {any} */ (window)
      w.fakePad = { id: 'Vendor: 054c', index: 0, connected: true, buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] }
      Object.defineProperty(navigator, 'getGamepads', { value: () => [w.fakePad] })
      document.getElementById('lookup-no')?.focus()
    })
    const press = async (/** @type {number} */ button) => {
      await page.evaluate((n) => { /** @type {any} */ (window).fakePad.buttons[n].pressed = true }, button)
      await new Promise((resolve) => setTimeout(resolve, 150))
      await page.evaluate((n) => { /** @type {any} */ (window).fakePad.buttons[n].pressed = false }, button)
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    await press(14)
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lookup-yes', 'gamepad reaches Yes')
    await press(15)
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'lookup-no', 'gamepad reaches No')
    await press(0)
    await page.waitForSelector('#lookup-consent[open]', { hidden: true })
  } else if (phase !== 'before') {
    assert.equal(await page.$('#lookup-consent[open]'), null, 'the answered question is not shown again')
  }
  await page.waitForFunction(async () => {
    const response = await fetch('/api/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const status = await response.json()
    return status.phase === 'ready' && status.discs === 1
  }, { timeout: 120000 })
  const result = await page.evaluate(async () => {
    const status = await (await fetch('/api/library', { method: 'POST', body: '{}' })).json()
    const albums = await (await fetch('/api/albums')).json()
    const tracks = await (await fetch(`/api/tracks/${albums[0].id}`)).json()
    return { status, albums, tracks, volume: localStorage.getItem('volume') }
  })
  assert.equal(result.status.folders[0].path.toLowerCase(), music.toLowerCase())
  assert.equal(result.volume, '0.375')
  assert.equal(result.albums.length, 1, 'the junction does not duplicate the album')
  assert.equal(result.albums[0].title, 'Upgrade Album')
  if (phase === 'before') {
    await page.evaluate(async () => {
      const response = await fetch('/api/library/online', { method: 'POST', body: JSON.stringify({ on: true }) })
      if (!response.ok) throw new Error(`online: ${response.status}`)
    })
    const settings = JSON.parse(await readFile(join(data, 'settings.json'), 'utf8'))
    assert.equal(settings.online, true)
    const index = JSON.parse(await readFile(join(data, 'library.json'), 'utf8'))
    previous = { id: result.albums[0].id, track: result.tracks[0].id, settings, files: index.files }
  } else if (phase === 'after') {
    const before = JSON.parse(await readFile(snapshot, 'utf8'))
    assert.equal(result.status.online, false, 'the No answer leaves lookups off')
    assert.equal(result.status.needsOnlineConsent, false)
    assert.equal(result.albums[0].id, before.id)
    assert.equal(result.albums[0].year, 1999)
    assert.equal(result.albums[0].hasCover, true)
    assert.equal(result.tracks[0].title, 'Previously found song')
    assert.ok((await page.evaluate(async (id) => (await fetch(`/api/cover/${id}`)).ok, before.id)), 'the cached cover is served')
    const index = JSON.parse(await readFile(join(data, 'library.json'), 'utf8'))
    for (const file of before.files) assert.ok(index.files.some((/** @type {any} */ now) => now.path === file.path && now.size === file.size && now.tags?.album === file.tags?.album), `missing indexed file ${file.path}`)
    assert.equal(JSON.parse(await readFile(join(data, 'found.json'), 'utf8')).discs[before.id].found.year, 1999)
    assert.deepEqual(await readFile(join(data, 'covers', before.id)), JPEG)
  } else {
    assert.equal(result.status.online, false, 'offline or missing setting stays off')
    assert.equal(result.status.needsOnlineConsent, false)
  }
  console.log(`ok ${phase}: installed ${config.about.version}, folder, album, junction and volume`)
} finally {
  await app.close()
}
if (previous) {
  // A representative 0.1.0 online cache, without contacting a third party in CI.
  await writeFile(snapshot, JSON.stringify(previous))
  await mkdir(join(data, 'covers'), { recursive: true })
  await writeFile(join(data, 'covers', previous.id), JPEG)
  await writeFile(join(data, 'found.json'), JSON.stringify({ discs: { [previous.id]: { asked: Date.now(), about: '0.1.0', cover: true, found: { artist: 'Upgrade Artist', title: 'Upgrade Album', year: 1999, group: 'legacy', release: null, art: [], tracks: { [previous.track]: { title: 'Previously found song', place: 0 } } } } } }))
}
process.exit()
