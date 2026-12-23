// node android/web/build.mjs [folder]: the page and its workers as the Android app carries them, out of src/ and server/library/.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
export const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))

/** What server/library/ takes from Node, and what it gets here. */
const NODE = { crypto: 'crypto.js', 'fs/promises': 'fs-promises.js', fs: 'fs.js', path: 'path.js', child_process: 'child_process.js' }
/** @type {import('esbuild').Plugin} */
const node = {
  name: 'node',
  setup(b) {
    b.onResolve({ filter: /^node:/ }, ({ path }) => {
      const own = NODE[/** @type {keyof typeof NODE} */ (path.slice(5))]
      return own ? { path: join(HERE, 'node', own) } : { errors: [{ text: `${path} has no stand-in in android/web/node/` }] }
    })
  }
}
/** @type {import('esbuild').BuildOptions} */
const shared = { bundle: true, format: 'esm', target: 'chrome111', minify: true, legalComments: 'none', absWorkingDir: ROOT, logLevel: 'warning', define: { SHELFWORN_VERSION: JSON.stringify(version) } }

/** server/library/ and whatever asks for it, as one file for a worker. @param {string} entry @param {string} outfile */
export const bundleLibrary = (entry, outfile) => build({ ...shared, entryPoints: [entry], outfile, plugins: [node], inject: [join(HERE, 'node/globals.js')] })
