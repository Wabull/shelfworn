import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['node_modules/', 'shots/', 'stages/', 'dist/', 'public/brand/'] },
  js.configs.recommended,
  { files: ['src/**'], languageOptions: { globals: { ...globals.browser, ...globals.worker } } },
  { files: ['server/**', 'desktop/**', 'test/**', 'tools/**', '*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } }
]
