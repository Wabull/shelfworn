// The installed 0.1.0 and then the installed candidate, on an expendable CI runner only.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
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
if (phase === 'before') {
  await mkdir(music, { recursive: true })
  await writeFile(join(music, 'track.flac'), flacFile({ artist: 'Upgrade Artist', album: 'Upgrade Album', title: 'Upgrade Track', number: 1, year: 2001, picture: JPEG }))
}
if (phase === 'offline' || phase === 'missing') {
  const settingsPath = join(data, 'settings.json')
  const settings = JSON.parse(await readFile(settingsPath, 'utf8'))
  if (phase === 'offline') settings.online = false
  else delete settings.online
  await writeFile(settingsPath, JSON.stringify(settings))
}
const app = await openProgram({ program, flags: ['--disable-gpu', '--enable-unsafe-swiftshader'] })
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
    }, music)
  }
  await page.waitForFunction(async () => {
    const response = await fetch('/api/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const status = await response.json()
    return status.phase === 'ready' && status.discs === 1
  }, { timeout: 120000 })
  const result = await page.evaluate(async () => ({
    status: await (await fetch('/api/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json(),
    albums: await (await fetch('/api/albums')).json(),
    volume: localStorage.getItem('volume')
  }))
  assert.equal(result.status.folders[0].path.toLowerCase(), music.toLowerCase())
  assert.equal(result.volume, '0.375')
  assert.equal(result.albums.length, 1)
  assert.equal(result.albums[0].title, 'Upgrade Album')
  assert.equal(result.albums[0].hasCover, true)
  if (phase === 'before') {
    await page.evaluate(async () => {
      const response = await fetch('/api/library/online', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) })
      if (!response.ok) throw new Error(`online: ${response.status}`)
    })
    const settings = JSON.parse(await readFile(join(data, 'settings.json'), 'utf8'))
    assert.equal(settings.online, true)
    await writeFile(snapshot, JSON.stringify({ id: result.albums[0].id, settings }))
  } else if (phase === 'after') {
    const before = JSON.parse(await readFile(snapshot, 'utf8'))
    assert.equal(result.status.online, true, 'the explicit 0.1.0 online choice stays enabled')
    assert.equal(result.albums[0].id, before.id)
    assert.deepEqual(JSON.parse(await readFile(join(data, 'settings.json'), 'utf8')), before.settings)
  } else {
    assert.equal(result.status.online, false, 'offline or missing setting stays off')
  }
  console.log(`ok ${phase}: installed ${config.about.version}, folder, album and volume; ${phase === 'after' ? 'online choice preserved' : 'online choice saved'}`)
} finally {
  await app.close()
}
