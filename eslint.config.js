import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['node_modules/', 'shots/', 'stages/'] },
  js.configs.recommended,
  { files: ['src/**'], languageOptions: { globals: { ...globals.browser, ...globals.worker } } },
  { files: ['server/**', 'test/**', 'tools/**', '*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } }
]
