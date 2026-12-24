import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const PANEL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')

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

test('panel packaging meets Orca constraints: relative paths, <1 MiB bundle, valid GLB, GPL notices, no XSS/network', async () => {
  const indexHtml = await readFile(join(PANEL_DIR, 'index.html'), 'utf8')
  assert.ok(indexHtml.includes('href="./panel.css"'))
  assert.ok(indexHtml.includes('src="./panel.js"'))
  assert.equal(/https?:\/\//i.test(indexHtml), false, 'index.html has no external URLs')

  const bundleStat = await stat(join(PANEL_DIR, 'panel.js'))
  assert.ok(bundleStat.size > 50_000 && bundleStat.size < 1024 * 1024, `panel.js size ${bundleStat.size} < 1 MiB`)

  const glb = await readFile(join(PANEL_DIR, 'assets', 'case.glb'))
  assert.equal(glb.subarray(0, 4).toString('ascii'), 'glTF', 'assets/case.glb has glTF magic header')
  assert.ok(glb.byteLength > 100_000)

  const licenses = await readFile(join(PANEL_DIR, 'LICENSES.md'), 'utf8')
  for (const token of ['GPL-3.0-or-later', '6cf475221aaa7de346e885746ddd8c64218074b0', '4b81cf96', 'three.js', 'MIT']) {
    assert.ok(licenses.includes(token), `LICENSES.md includes ${token}`)
  }

  const srcFiles = await walkFiles(join(PANEL_DIR, 'src'))
  for (const file of srcFiles) {
    const raw = await readFile(file, 'utf8')
    // Strip single-line and block comments so assertions inspect executable code
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    assert.equal(/\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\.write\b/.test(code), false, `${file}: no HTML interpolation`)
    assert.equal(/\blocalStorage\b|\bsessionStorage\b/.test(code), false, `${file}: no session persistence`)
    assert.equal(/https?:\/\//i.test(code), false, `${file}: no runtime network URLs`)
    assert.equal(/['"]\/models\//.test(code), false, `${file}: no root-relative /models/ path`)
  }
})
