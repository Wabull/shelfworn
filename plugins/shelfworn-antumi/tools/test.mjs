import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { build, orca, project, scratch } from './host.mjs'
import { orcaAdapter } from './adapt.mjs'

const run = await mkdtemp(join(scratch, 'test-'))
for (const directory of ['home', 'roaming', 'local', 'tmp']) await mkdir(join(run, directory))
const env = { ...process.env, HOME: join(run, 'home'), USERPROFILE: join(run, 'home'),
  APPDATA: join(run, 'roaming'), LOCALAPPDATA: join(run, 'local'),
  TEMP: join(run, 'tmp'), TMP: join(run, 'tmp'), TMPDIR: join(run, 'tmp') }
for (const key of Object.keys(env)) if (/^(SHELFWORN_|ORCA_)/.test(key)) delete env[key]
const tests = []
async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) await collect(path)
    if (entry.isFile() && entry.name.endsWith('.test.mjs') &&
        !['integration.test.mjs', 'packaging.test.mjs'].includes(entry.name)) tests.push(path)
  }
}
await collect(join(orca, 'orca', 'test'))
const bundled = join(run, 'adapter.test.mjs')
await build({ entryPoints: [join(project, 'test/adapter.test.mjs')], outfile: bundled,
  bundle: true, format: 'esm', platform: 'node', plugins: [orcaAdapter] })
const nativeOnly = ['state and raster inputs are bounded, typed and canonical',
  'ten fixture process cycles', 'denied startup is sanitized', 'malformed native command']
const skip = '--test-skip-pattern=' + nativeOnly.join('|')
const result = spawnSync(process.execPath, ['--test', skip, ...tests.sort(), bundled], {
  cwd: orca, env, stdio: 'inherit', windowsHide: true
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
