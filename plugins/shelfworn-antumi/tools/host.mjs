import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const project = fileURLToPath(new URL('../', import.meta.url))
export const scratch = join(project, '.work')
export const orca = join(scratch, 'orca')
export const pin = 'f006d89a129c801f1e117dfe65198a10a9f11f5c'
const pinned = join(scratch, 'antumi-' + pin)
const repository = process.env.SHELFWORN_HOST_REPO
const toolRoot = process.env.SHELFWORN_HOST_TOOLS ?? repository
const require = createRequire(join(orca, 'package.json'))
export const { build } = require('esbuild')
export const nodePaths = toolRoot ? ['plugin-sdk', 'desktop', 'core', 'daemon', 'protocol'].map(
  name => join(toolRoot, 'packages', name, 'node_modules')
).concat(join(toolRoot, 'node_modules')) : []

function git(...args) {
  if (!repository) throw new Error('Set SHELFWORN_HOST_REPO to a local Antumi repository containing the pinned commit.')
  return execFileSync('git', ['-C', repository, ...args], { windowsHide: true, maxBuffer: 24 * 1024 * 1024 })
}

let paths
const extracted = new Set()
export function source(name) {
  paths ??= new Set(git('ls-tree', '-r', '--name-only', '-z', pin).toString('utf8').split('\0'))
  if (!paths.has(name)) throw new Error('File absent from pinned Antumi tree: ' + name)
  const out = join(pinned, name)
  if (!extracted.has(name)) {
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, git('cat-file', 'blob', pin + ':' + name))
    extracted.add(name)
  }
  return out
}

function findSource(name) {
  const root = name.replace(/\.js$/, '')
  return [name, root + '.ts', root + '.tsx', root + '.mjs', root + '.js', root + '/index.ts'].find(path => paths.has(path))
}

export const pinnedImports = {
  name: 'released-antumi',
  setup(builder) {
    const aliases = {
      '@antumi/plugin-sdk': 'plugin-sdk/src/plugin-runtime.ts',
      '@antumi/plugin-sdk/page': 'plugin-sdk/src/page-bridge.ts',
      '@antumi/protocol': 'protocol/src/index.ts',
      '@antumi/protocol/node': 'protocol/src/node/index.ts'
    }
    builder.onResolve({ filter: /^@antumi\// }, ({ path }) => {
      if (aliases[path]) return { path: source('packages/' + aliases[path]) }
    })
    builder.onResolve({ filter: /^\.{1,2}\// }, ({ path, importer }) => {
      if (!importer.toLowerCase().startsWith(pinned.toLowerCase() + sep)) return
      const name = findSource(relative(pinned, resolve(dirname(importer), path)).replaceAll('\\', '/'))
      if (name) return { path: source(name) }
    })
  }
}
