// SPDX-License-Identifier: GPL-3.0-or-later
// Packaging, de-vendoring, asset budget (<1 MiB), and source hygiene checks for orca/.

import assert from 'node:assert/strict'
import { access, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FILES } from '../../src/lettering.js'

const ORCA_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PANEL_DIR = join(ORCA_DIR, 'panel')
const MAX_PANEL_FILE_BYTES = 1024 * 1024

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true })
  /** @type {string[]} */
  const out = []
  for (const e of entries) {
    const full = join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walkFiles(full)))
    else out.push(full)
  }
  return out
}

async function exists(path) {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

test('orca-plugin.json manifest declares zero capabilities and unified Shelfworn sidebar panel', async () => {
  const manifest = JSON.parse(await readFile(join(ORCA_DIR, 'orca-plugin.json'), 'utf8'))
  assert.equal(manifest.manifestVersion, 2)
  assert.equal(manifest.id, 'shelfworn')
  assert.equal(manifest.execution, 'trusted-worker')
  assert.equal(manifest.main, 'worker/main.mjs')
  assert.deepEqual(manifest.capabilities, [])
  assert.deepEqual(manifest.contributes.panels.map((p) => [p.id, p.entry, p.whenHidden]), [
    ['shelfworn', 'panel/shelfworn.html', 'keep']
  ])
})

test('built panel bundles and staged assets stay under Orca 1 MiB limit with zero vendored upstream copies', async () => {
  // Zero duplicated upstream directories.
  for (const forbiddenDir of [
    join(PANEL_DIR, 'vendor'),
    join(PANEL_DIR, 'src', 'shelfworn'),
    join(ORCA_DIR, 'worker', 'vendor')
  ]) {
    assert.equal(await exists(forbiddenDir), false, `must not contain duplicated directory: ${forbiddenDir}`)
  }

  for (const [htmlFile, cssRefs, jsRef] of [
    ['shelfworn.html', ['./now-playing.css', './local.css', './shelfworn.css'], './shell.js'],
    ['now-playing.html', ['./now-playing.css'], './panel.js'],
    ['local.html', ['./local.css'], './local.js']
  ]) {
    const html = await readFile(join(PANEL_DIR, htmlFile), 'utf8')
    for (const cssRef of cssRefs) {
      assert.ok(html.includes(`href="${cssRef}"`), `${htmlFile} references ${cssRef}`)
    }
    assert.ok(html.includes(`src="${jsRef}"`), `${htmlFile} references ${jsRef}`)
    assert.equal(/https?:\/\//i.test(html), false, `${htmlFile} has no external URLs`)
    assert.equal(/(?:src|href)="\//.test(html), false, `${htmlFile} uses relative URLs only`)
  }

  for (const bundle of ['shell.js', 'panel.js', 'local.js', 'feeder-worker.js', 'reel-worklet.js']) {
    const info = await stat(join(PANEL_DIR, bundle))
    assert.ok(info.size > 1_000 && info.size < MAX_PANEL_FILE_BYTES, `${bundle} (${info.size} bytes) must be < 1 MiB`)
  }

  const chunkDir = join(PANEL_DIR, 'chunks')
  let chunkContents = ''
  if (await exists(chunkDir)) {
    const chunks = (await readdir(chunkDir)).filter((f) => f.endsWith('.js'))
    for (const chunk of chunks) {
      const full = join(chunkDir, chunk)
      const info = await stat(full)
      assert.ok(info.size > 100 && info.size < MAX_PANEL_FILE_BYTES, `chunks/${chunk} (${info.size} bytes) must be < 1 MiB`)
      chunkContents += '\n' + await readFile(full, 'utf8')
    }
  }

  // Local bundle (+ shared chunks) must not publish to mediaSession, must not carry /models/ root-relative URLs, and must reference workers.
  const localBundle = await readFile(join(PANEL_DIR, 'local.js'), 'utf8')
  const combinedLocal = localBundle + chunkContents
  assert.equal(combinedLocal.includes('mediaSession'), false, 'local.js and chunks do not touch navigator.mediaSession')
  assert.equal(combinedLocal.includes('/models/case.glb'), false, 'local.js rewrote /models/case.glb')
  assert.equal(combinedLocal.includes('/models/double.glb'), false, 'local.js rewrote /models/double.glb')
  assert.ok(combinedLocal.includes('./assets/case.glb'))
  assert.ok(combinedLocal.includes('./assets/double.glb'))
  assert.ok(localBundle.includes('feeder-worker.js'))
  assert.ok(localBundle.includes('reel-worklet.js'))

  for (const model of ['case.glb', 'double.glb']) {
    const bytes = await readFile(join(PANEL_DIR, 'assets', model))
    assert.equal(bytes.subarray(0, 4).toString('ascii'), 'glTF', `${model} has glTF magic header`)
    assert.ok(bytes.byteLength > 100_000 && bytes.byteLength < MAX_PANEL_FILE_BYTES, `${model} (${bytes.byteLength} bytes) < 1 MiB`)
  }

  const fontFiles = [...new Set(FILES.map(([, file]) => file.replace(/^\/font\//, '')))]
  for (const fontFile of fontFiles) {
    const info = await stat(join(PANEL_DIR, 'assets', 'font', fontFile))
    assert.ok(info.size > 1_000 && info.size < MAX_PANEL_FILE_BYTES, `font ${fontFile} staged and < 1 MiB`)
  }
})

test('panel sources and docs keep GPL notices clean and free of XSS, localStorage or network URLs', async () => {
  const licenses = await readFile(join(PANEL_DIR, 'LICENSES.md'), 'utf8')
  for (const token of ['GPL-3.0-or-later', 'three.js', 'MIT', 'FidelityFX', 'Apache-2.0']) {
    assert.ok(licenses.includes(token), `LICENSES.md includes ${token}`)
  }

  const STORAGE_ALLOWLIST = new Set([
    resolve(PANEL_DIR, 'src', 'local', 'holiday-card.js')
  ])
  const HOLIDAY_ALLOWLIST = new Set([
    resolve(PANEL_DIR, 'src', 'local', 'holiday-card.js'),
    resolve(ORCA_DIR, 'test', 'local', 'holiday-card.test.mjs')
  ])

  const srcFiles = await walkFiles(join(PANEL_DIR, 'src'))
  for (const file of srcFiles) {
    const raw = await readFile(file, 'utf8')
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    const allowsStorage = STORAGE_ALLOWLIST.has(resolve(file))
    assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\.write\b/.test(code), false, `${file}: no HTML interpolation`)
    if (!allowsStorage) {
      assert.equal(/\blocalStorage\b|\bsessionStorage\b/.test(code), false, `${file}: no session persistence`)
    }
    const withoutSvgNs = code.replaceAll('http://www.w3.org/2000/svg', '')
    assert.equal(/https?:\/\//i.test(withoutSvgNs), false, `${file}: no runtime network URLs`)
    assert.equal(/['"]\/models\//.test(code), false, `${file}: no root-relative /models/ path`)
  }

  // Keep internal/fork wording absent across orca/ (exempting the standalone holiday greeting card).
  const checkRoots = [join(PANEL_DIR, 'src'), join(ORCA_DIR, 'worker'), join(ORCA_DIR, 'tools'), join(ORCA_DIR, 'README.md'), join(ORCA_DIR, 'ARCHITECTURE.md'), join(ORCA_DIR, 'NOTICE.md')]
  const PRIVATE_TERMS = new RegExp(`\\b(?:VENDOR-` + `MANIFEST|item\\s+(?:995|1022|1032|1033)|Wa` + `bull|HAND` + `OFF)\\b`, 'i')
  for (const target of checkRoots) {
    const info = await stat(target)
    const files = info.isDirectory() ? await walkFiles(target) : [target]
    for (const file of files) {
      if (HOLIDAY_ALLOWLIST.has(resolve(file))) continue
      const content = await readFile(file, 'utf8')
      assert.equal(PRIVATE_TERMS.test(content), false, `${file}: no private/fork wording`)
    }
  }
})
