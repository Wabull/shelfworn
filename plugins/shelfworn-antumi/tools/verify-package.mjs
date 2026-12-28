import { build, nodePaths, pinnedImports, project, scratch, source } from './host.mjs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'

const output = join(scratch, 'released-runtime.mjs')
const modulePath = name => JSON.stringify(source('packages/core/src/' + name).replaceAll('\\', '/'))
await build({
  stdin: { contents: [
    'export { extractPlugin, readManifest, packagePath } from ' + modulePath('plugin-package.ts'),
    'export { PluginProcess } from ' + modulePath('plugin-process.ts'),
    'export { readPluginPageFiles, pluginPageType } from "@antumi/protocol"'
  ].join('\n'), resolveDir: project },
  absWorkingDir: project, bundle: true, outfile: output, platform: 'node', format: 'esm',
  nodePaths, plugins: [pinnedImports],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' }
})
await (await import('./verify-shelf.mjs')).verify(await import(pathToFileURL(output)), process.argv.includes('--visual'))
