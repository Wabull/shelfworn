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

/** Where the page asks for one of these, it gets the telephone's own. */
const SEAMS = { './players/player.js': 'player.js', './quality.js': 'quality.js', './words.js': 'words.js', './keys.js': 'gestures.js' }
/** @type {import('esbuild').Plugin} */
const seams = {
  name: 'seams',
  setup(b) {
    b.onResolve({ filter: /^\.\// }, ({ path, importer }) => {
      const own = SEAMS[/** @type {keyof typeof SEAMS} */ (path)]
      return own && dirname(importer) === join(ROOT, 'src') ? { path: join(HERE, own) } : undefined
    })
    b.onResolve({ filter: /^\/brand\// }, ({ path }) => ({ path, external: true }))
  }
}
/** What the page may load and run: its own files, and what it makes itself. The Android half lets nothing else out either. */
const POLICY = [
  "default-src 'none'", "script-src 'self'", "worker-src 'self'", "style-src 'self'", "style-src-attr 'unsafe-inline'", "img-src 'self' blob:", "font-src 'self'", "connect-src 'self' blob:", "media-src blob:", "base-uri 'none'", "form-action 'none'"
].join('; ')

/** Changes one thing that has to be there. @param {string} text @param {RegExp} what @param {string} to */
function swap(text, what, to) {
  if (!what.test(text)) throw new Error(`public/index.html has no ${what}`)
  return text.replace(what, () => to)
}

/** Makes the whole page in a folder, which is emptied first. @param {string} to */
export async function buildPage(to) {
  await rm(to, { recursive: true, force: true })
  await mkdir(join(to, 'src'), { recursive: true })
  await cp(join(ROOT, 'public'), to, { recursive: true, filter: (path) => !path.endsWith('.d.ts') })
  // The server tells the language to its own page by a cookie: here there is no server.
  const page = { ...shared, inject: [join(HERE, 'fetch.js')], plugins: [seams], define: { ...shared.define, 'document.cookie': 'globalThis.untold' } }
  await Promise.all([
    build({ ...page, entryPoints: [join(HERE, 'main.js')], outfile: join(to, 'src/main.js') }),
    build({ ...page, entryPoints: [join(ROOT, 'src/painter.js')], outfile: join(to, 'src/painter.js') }),
    bundleLibrary(join(HERE, 'library.js'), join(to, 'library.js'))
  ])
  const html = await readFile(join(to, 'index.html'), 'utf8')
  const bare = swap(html, /<script type="importmap">.*?<\/script>\r?\n/, '')
  await writeFile(join(to, 'index.html'), swap(bare, /<meta charset="utf-8" \/>\r?\n/, `<meta charset="utf-8" />\n<meta http-equiv="content-security-policy" content="${POLICY}" />\n`))
  await writeFile(join(to, 'style.css'), `${await readFile(join(to, 'style.css'), 'utf8')}\n${await readFile(join(HERE, 'android.css'), 'utf8')}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildPage(resolve(process.argv[2] ?? join(ROOT, 'dist/android')))
