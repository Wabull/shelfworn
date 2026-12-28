// SPDX-License-Identifier: GPL-3.0-or-later
import { runPlugin } from '@antumi/plugin-sdk'
import manifest from '../manifest.json'
import { dispatch, envelope } from './request.mjs'

runPlugin({
  manifest,
  views: {
    shelf: {
      request(body, { dataDir, signal, settings }) {
        return envelope(dispatch({ dataDir, signal, settings }), body)
      }
    }
  }
})
