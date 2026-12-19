import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['node_modules/', 'shots/', 'stages/', 'web/dist/', 'web/app/brand/', '.skills/'] },
  js.configs.recommended,
  { files: ['src/**', 'web/app/**'], languageOptions: { globals: { ...globals.browser, ...globals.worker } } },
  { files: ['server/**', 'test/**', 'tools/**', 'web/tools/**', 'web/build.mjs', '*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } }
]
