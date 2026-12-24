// Reproducible build script for plugins/shelfworn-orca/panel/panel.js
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Usage:
//   node plugins/shelfworn-orca/panel/build.mjs --deps-dir <dir-containing-node_modules>
//
// Resolves pinned `esbuild` (0.28.2) and `three` (0.182.0) from --deps-dir (or NODE_PATH / repo
// node_modules), bundles src/main.js cleanly into panel.js (< 1 MiB, zero bare imports, zero
// runtime network calls), and prints SHA-256 and byte size.

import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PANEL_DIR = dirname(fileURLToPath(import.meta.url))
const MAX_BUNDLE_BYTES = 1024 * 1024 // Orca plugin 1 MiB per-file limit

function parseArgs(argv) {
  let depsDir = ''
  let outFile = join(PANEL_DIR, 'panel.js')
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--deps-dir' && argv[i + 1]) {
      depsDir = resolve(argv[++i])
    } else if (argv[i] === '--out' && argv[i + 1]) {
      outFile = resolve(argv[++i])
    }
  }
  return { depsDir, outFile }
}

const { depsDir, outFile } = parseArgs(process.argv.slice(2))
const resolveAnchor = depsDir ? join(depsDir, 'package.json') : join(PANEL_DIR, 'package.json')
const req = createRequire(resolveAnchor)

const esbuild = req('esbuild')
const depsNodeModules = depsDir ? join(depsDir, 'node_modules') : ''
const threePkg = depsNodeModules
  ? JSON.parse(await readFile(join(depsNodeModules, 'three', 'package.json'), 'utf8'))
  : { version: 'local' }

const banner = [
  '/*!',
  ' * Shelfworn Now Playing for Orca — Panel Runtime Bundle',
  ' * SPDX-License-Identifier: GPL-3.0-or-later',
  ' * Reuses Shelfworn (commit 6cf475221aaa7de346e885746ddd8c64218074b0, tree 4b81cf96),',
  ` * three.js ${threePkg.version} (MIT), and AMD FidelityFX Super Resolution 1 EASU shader idea (MIT).`,
  ' * See ./LICENSES.md for complete notices and modification history.',
  ' */'
].join('\n')

await esbuild.build({
  entryPoints: [join(PANEL_DIR, 'src', 'main.js')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  banner: { js: banner },
  nodePaths: depsNodeModules ? [depsNodeModules] : [],
  logLevel: 'info'
})

const bytes = await readFile(outFile)
const info = await stat(outFile)
const sha256 = createHash('sha256').update(bytes).digest('hex')

if (info.size >= MAX_BUNDLE_BYTES) {
  throw new Error(`Bundle ${outFile} is ${info.size} bytes, exceeding Orca 1 MiB limit`)
}

const assets = join(PANEL_DIR, 'assets')
await mkdir(assets, { recursive: true })
await copyFile(resolve(PANEL_DIR, '../../../public/models/case.glb'), join(assets, 'case.glb'))

console.log(JSON.stringify({
  outFile,
  bytes: info.size,
  sha256,
  threeVersion: threePkg.version,
  esbuildVersion: esbuild.version
}, null, 2))
