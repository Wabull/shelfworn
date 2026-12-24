import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['node_modules/', 'shots/', 'stages/', 'dist/', 'web/dist/', 'android/app/', 'android/build/', 'public/brand/', '.skills/', 'plugins/shelfworn-orca/panel/panel.js'] },
  js.configs.recommended,
  { files: ['src/**', 'web/app/**', 'android/web/*.js', 'android/web/node/**'], languageOptions: { globals: { ...globals.browser, ...globals.worker } } },
  { files: ['android/web/**'], languageOptions: { globals: { android: 'readonly', SHELFWORN_VERSION: 'readonly' } } },
  { files: ['plugins/shelfworn-orca/panel/src/**'], languageOptions: { globals: { ...globals.browser, ...globals.worker } } },
  { files: ['plugins/shelfworn-orca/{worker,test,panel/tests}/**/*.mjs', 'plugins/shelfworn-orca/panel/build.mjs'], languageOptions: { globals: { ...globals.node } } },
  { files: ['plugins/shelfworn-orca/panel/src/state-model.js'], languageOptions: { globals: { Buffer: 'readonly' } } },
  { files: ['plugins/shelfworn-orca/worker/bridge.mjs'], rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  // The metadata validator deliberately rejects control characters.
  { files: ['plugins/shelfworn-orca/worker/contract.mjs'], rules: { 'no-control-regex': 'off' } },
  { files: ['server/**', 'desktop/**', 'test/**', 'tools/**', 'web/tools/**', 'web/build.mjs', 'android/web/*.mjs', '*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } }
]
