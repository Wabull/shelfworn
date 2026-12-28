import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { orca, project, scratch } from './host.mjs'

const parentScript = String.raw`
const frame = document.querySelector('iframe');
const token = 'shelfworn-test-frame';
let state;
addEventListener('message', async ({source, data}) => {
  if (source !== frame.contentWindow || data?.antumiPluginPage !== token) return;
  const send = message => source.postMessage({antumiPluginPage: token, ...message}, '*');
  if (data.kind === 'state') state = data.value;
  if (data.kind === 'ready') send({kind:'init', state, theme:{scheme:'dark',variables:{}}, locale:'en'});
  if (data.kind === 'call') {
    const result = await fetch('/rpc', {method:'POST', body:JSON.stringify(data.params)}).then(r => r.json());
    send({kind:'response', id:data.id, result});
  }
});
window.hideShelf = () => frame.remove();
window.showShelf = () => {frame.src = '/shelf/index.html#' + token; document.body.append(frame)};
window.shelfState = () => state;
window.showShelf();
`
const baselineScript = String.raw`
window.orca = {plugin:{async request(method, params, options) {
  if (method === 'wait') await new Promise(resolve => setTimeout(resolve, 2000));
  const answer = await fetch('/orca-rpc', {method:'POST', body:JSON.stringify({method,params}), signal:options?.signal}).then(r => r.json());
  if (!answer.ok) throw Object.assign(new Error(answer.reason), {code:answer.code});
  return answer.data;
}}};
`

export async function verify(released, visual) {
  const { extractPlugin, readManifest, packagePath, PluginProcess, readPluginPageFiles, pluginPageType } = released
  await mkdir(scratch, { recursive: true })
  const runDir = await mkdtemp(join(scratch, 'verify-'))
  const installed = join(runDir, 'package')
  const dataDir = join(runDir, 'data')
  await mkdir(installed)
  const zip = await readFile(join(project, 'dist/shelfworn-antumi.zip'))
  await extractPlugin(zip, installed)
  const manifest = await readManifest(installed, '0.25.0')
  const view = manifest.contributes.views[0]
  assert.equal(manifest.contributes.views.length, 1)
  assert.deepEqual([view.id, view.slot, view.render], ['shelf', 'panel', 'frame'])
  const panel = join(installed, 'panel')
  const files = await Promise.all((await readdir(panel)).map(async path => ({
    path, base64: (await readFile(join(panel, path))).toString('base64')
  })))
  const bundle = readPluginPageFiles({ files, entry: basename(view.entry), version: manifest.version }, b64 => Buffer.from(b64, 'base64'))
  const engine = new PluginProcess(manifest, packagePath(installed, manifest.entry.main), process.env,
    line => console.error('Packaged subprocess:', line))
  const context = { dataDir, locale: 'en', settings: {}, secrets: {} }
  const request = (method, params = {}) => engine.call('page', {
    page: 'shelf', method: 'request', params: { method, params }, context
  }).then(answer => answer.result)
  const checked = async (method, params) => {
    const result = await request(method, params)
    assert.equal(result?.ok, true, JSON.stringify(result))
    return result.data
  }
  try {
    const hello = await engine.call('handshake', { protocolVersion: 1 })
    assert.equal(hello.id, manifest.id)
    assert.equal((await checked('local.config')).status, 'unconfigured')
    const { makeMultiAlbumFixture } = await import(pathToFileURL(join(orca, 'orca/tools/make-library-fixture.mjs')))
    const fixtures = await makeMultiAlbumFixture(join(runDir, 'synthetic'))
    assert.equal((await checked('local.setFolder', { path: fixtures.libraryRoot })).status, 'ready')
    const library = await checked('local.library')
    assert.equal(library.albums.length, 3)
    const doubled = library.albums.find(album => album.discs === 2)
    assert.ok(doubled)
    const tracks = await checked('local.tracks', { albumId: doubled.id })
    assert.equal(tracks.tracks.length, 5)
    assert.equal((await checked('snapshot')).status, 'unavailable')
    console.log(JSON.stringify({ zip: zip.length, files: files.length, frameBytes: bundle.bytes, albums: library.albums.length, doubleTracks: tracks.tracks.length }))
    if (visual) await compare({ runDir, bundle, pluginPageType, fixtures, request })
    const originalRoot = fixtures.libraryRoot
    const absent = join(runDir, 'album-away')
    const albumFolder = join(originalRoot, 'Aurelia Quartet')
    const albumIds = albums => albums.map(album => album.id)
    await rename(albumFolder, absent)
    try {
      const remaining = (await checked('local.library')).albums
      assert.equal(remaining.length, 2)
      assert.ok(remaining.some(album => album.id === doubled.id && album.discs === 2))
      assert.ok(albumIds(remaining).every(id => albumIds(library.albums).includes(id)))
    } finally {
      await rename(absent, albumFolder)
    }
    assert.deepEqual(albumIds((await checked('local.library')).albums), albumIds(library.albums))
    const backupRoot = originalRoot + '-offline'
    await rename(originalRoot, backupRoot)
    try {
      assert.equal((await checked('local.config')).status, 'missing')
      await mkdir(originalRoot)
      try {
        assert.equal((await checked('local.config')).status, 'unreadable')
        assert.deepEqual((await checked('local.library')).albums, [])
      } finally {
        await rmdir(originalRoot)
      }
    } finally {
      await rename(backupRoot, originalRoot)
    }
    assert.deepEqual((await checked('local.library')).albums.map(album => album.id), library.albums.map(album => album.id))
    const configFile = join(dataDir, 'antumi-library.json')
    const saved = await readFile(configFile)
    await writeFile(configFile, 'corrupt')
    try {
      assert.equal((await checked('local.config')).status, 'unreadable')
      assert.deepEqual((await checked('local.library')).albums, [])
    } finally {
      await writeFile(configFile, saved)
    }
    assert.equal((await checked('local.config')).status, 'ready')
    console.log('Packaged backend retained classification through an album disappearance, refused a replacement folder and corrupt config, and recovered the original album IDs')
  } finally {
    engine.stop()
  }
}

async function compare({ runDir, bundle, pluginPageType, fixtures, request }) {
  const { registerLocal } = await import(pathToFileURL(join(orca, 'orca/worker/local-bridge.mjs')))
  const handlers = new Map()
  const dispose = registerLocal({ panels: { handle(method, handler) {
    handlers.set(method, handler)
    return { dispose() { handlers.delete(method) } }
  } } }, { dataDir: join(runDir, 'baseline'), panelId: 'shelf' })
  const sources = { panel: { id: 'fixture', contributionId: 'shelf', surface: 'panel' } }
  await handlers.get('local.setFolder')({ path: fixtures.libraryRoot }, sources)
  const original = join(orca, 'orca/panel')
  const calls = []
  const server = createServer((req, res) => {
    void serve(req, res).catch(error => {
      res.writeHead(500)
      res.end('Harness error')
      console.error(error)
    })
  })
  async function serve(req, res) {
    const send = (type, content, headers = {}) => {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...headers })
      res.end(content)
    }
    const route = new URL(req.url, 'http://localhost').pathname
    if (route === '/rpc' || route === '/orca-rpc') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const { method, params } = JSON.parse(Buffer.concat(chunks).toString())
      calls.push({ experience: route, method })
      let answer
      if (route === '/orca-rpc' && handlers.has(method)) {
        try { answer = { ok: true, data: await handlers.get(method)(params, sources) } }
        catch (error) { answer = { ok: false, code: error.code, reason: error.message } }
      } else {
        answer = await request(method, params).catch(error => {
          if (error.outcome !== 'cancelled') throw error
          return { ok: false, code: 'cancelled' }
        })
      }
      return send('application/json', JSON.stringify(answer))
    }
    if (route === '/host') return send('text/html', '<!doctype html><style>body{margin:0;background:#17171b}iframe{width:100vw;height:100vh;display:block;border:0}</style><iframe sandbox="allow-scripts" title="Shelfworn"></iframe><script src="/host.js"></script>')
    if (route === '/host.js') return send('text/javascript', parentScript)
    if (route === '/orca/bridge.js') return send('text/javascript', baselineScript)
    if (route.startsWith('/shelf/')) {
      const path = route.slice('/shelf/'.length)
      const file = bundle.files.get(path)
      if (file) return send(pluginPageType(path), file, {
        'content-security-policy': bundle.policy(origin), 'x-content-type-options': 'nosniff'
      })
    }
    if (/^\/orca\/[A-Za-z0-9._/-]+$/.test(route) && !route.includes('..')) {
      const path = route.slice('/orca/'.length)
      const file = await readFile(join(original, path)).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      if (file && path === 'shelfworn.html') return send('text/html',
        file.toString().replace('<script type="module"', '<script src="./bridge.js"></script><script type="module"'))
      const types = { '.glb': 'model/gltf-binary', '.png': 'image/png', '.svg': 'image/svg+xml' }
      if (file) return send(pluginPageType(path) ?? types[extname(path)] ?? 'application/octet-stream', file)
    }
    res.writeHead(404).end()
  }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  let browser
  try {
    const toolRoot = process.env.SHELFWORN_HOST_TOOLS ?? process.env.SHELFWORN_HOST_REPO
    const require = createRequire(join(toolRoot, 'packages/desktop/package.json'))
    const { chromium } = require('playwright-core')
    const browserHome = join(runDir, 'browser')
    await mkdir(browserHome)
    browser = await chromium.launchPersistentContext(browserHome, {
      executablePath: process.env.SHELFWORN_CHROME,
      headless: true, reducedMotion: 'reduce', viewport: { width: 350, height: 760 },
      env: { ...process.env, TEMP: browserHome, TMP: browserHome, APPDATA: browserHome, LOCALAPPDATA: browserHome },
      args: ['--mute-audio', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking', '--no-first-run', '--disable-breakpad']
    })
    await browser.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const evidence = join(project, 'evidence')
    await mkdir(evidence, { recursive: true })
    for (const [name, url] of [['orca', '/orca/shelfworn.html'], ['antumi', '/host']]) {
      const page = await browser.newPage()
      await page.clock.setFixedTime(new Date('2026-06-16T12:00:00.000Z'))
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      page.setDefaultTimeout(15_000)
      const scoped = name === 'orca' ? page : page.frameLocator('iframe')
      const stage = scoped.locator('#sw-stage')
      const caption = scoped.locator('.sw-focus-title')
      const play = scoped.locator('#sw-play')
      try {
        await page.goto(origin + url)
        await scoped.locator('.sw-focus-title').filter({ hasText: 'Glass Harbor' }).waitFor()
        await stage.locator('canvas').first().waitFor()
        const unwrap = scoped.getByRole('button', { name: 'Click to unwrap holiday greeting' })
        if (await unwrap.isVisible()) {
          await unwrap.click()
          await scoped.getByRole('button', { name: 'Open shelf', exact: true }).click()
          await scoped.getByRole('dialog', { name: 'Holiday greeting card' }).waitFor({ state: 'hidden' })
        }
        assert.equal(await stage.evaluate(el => !!el.querySelector('canvas').getContext('webgl2')), true)
        await page.waitForTimeout(2200)
        await page.screenshot({ path: join(evidence, name + '-narrow.png') })
        await stage.press('ArrowRight')
        await scoped.locator('.sw-focus-title').filter({ hasText: 'Twin Horizons' }).waitFor()
        await stage.press('Enter')
        await scoped.locator('#sw-open[aria-pressed="true"]').waitFor()
        await page.setViewportSize({ width: 690, height: 760 })
        assert.match(await caption.innerText(), /Twin Horizons/)
        await scoped.locator('#sw-open[aria-pressed="true"]').waitFor()
        // Expanded art textures and the resize pose may settle after the open button changes.
        await page.waitForTimeout(2200)
        await page.screenshot({ path: join(evidence, name + '-wide.png') })
        await play.click()
        await scoped.locator('#sw-play[aria-label="Pause"]').waitFor()
        await scoped.locator('.sw-mute-btn').click()
        await stage.press('Escape')
        await scoped.locator('#sw-open[aria-pressed="false"]').waitFor()
        if (name === 'antumi') {
          await stage.press('Enter')
          await page.waitForFunction(() => window.shelfState()?.open === true)
          await page.evaluate(() => window.hideShelf())
          await page.evaluate(() => window.showShelf())
          await scoped.locator('.sw-focus-title').filter({ hasText: 'Twin Horizons' }).waitFor()
          await scoped.locator('#sw-open[aria-pressed="true"]').waitFor()
        }
        console.log(name + ' narrow/wide WebGL, keyboard browse, double case, play, mute and close verified')
      } catch (error) {
        await page.screenshot({ path: join(evidence, name + '-diagnostic.png') })
        console.error(JSON.stringify({ name, caption: await caption.textContent({ timeout: 1500 }).catch(() => null), errors, calls }))
        throw error
      } finally {
        await page.close()
      }
    }
    for (const experience of ['/orca-rpc', '/rpc']) assert.ok(calls.some(call => call.experience === experience && call.method === 'local.audio'))
    await writeFile(join(evidence, 'bridge-methods.json'), JSON.stringify(calls, null, 2) + '\n')
  } finally {
    await browser?.close()
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await dispose()
  }
}
