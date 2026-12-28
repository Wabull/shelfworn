import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { build, nodePaths, orca, pinnedImports, project, scratch } from './host.mjs'
import { orcaAdapter, replace } from './adapt.mjs'

await import('./models.mjs')
const stage = join(scratch, 'package')
const panel = join(stage, 'panel')
const originalPanel = join(orca, 'orca/panel')
await mkdir(panel, { recursive: true })
const shared = { absWorkingDir: project, bundle: true, charset: 'utf8', legalComments: 'none',
  nodePaths: [join(orca, 'node_modules'), ...nodePaths], plugins: [orcaAdapter, pinnedImports] }
await Promise.all([
  build({ ...shared, entryPoints: ['src/frame.js'], outfile: join(panel, 'shell.js'), platform: 'browser',
    format: 'iife', target: 'chrome130', minify: true, define: { 'import.meta.url': 'location.href' } }),
  build({ ...shared, entryPoints: ['src/backend.mjs'], outfile: join(stage, 'main.mjs'), platform: 'node',
    format: 'esm', target: 'node22', minify: true,
    banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' } })
])
const html = replace(await readFile(join(originalPanel, 'shelfworn.html'), 'utf8'), 'type="module" ', '')
await writeFile(join(panel, 'index.html'), html)
for (const css of ['shelfworn.css', 'local.css', 'now-playing.css']) {
  const styles = await readFile(join(originalPanel, css), 'utf8')
  // The released frame policy has no font-src. Use the existing fallback stacks.
  await writeFile(join(panel, css), styles.replace(/@font-face\s*\{[^}]*\}/g, ''))
}
for (const file of ['manifest.json', 'LICENSE', 'NOTICE.md']) await copyFile(join(project, file), join(stage, file))
await copyFile(join(orca, 'node_modules/three/LICENSE'), join(stage, 'THREE-LICENSE.txt'))
await copyFile(join(orca, 'orca/NOTICE.md'), join(stage, 'ORCA-NOTICE.md'))
execFileSync(process.env.SHELFWORN_PYTHON ?? 'python', ['-B', join(project, 'tools/package.py')], { stdio: 'inherit' })
