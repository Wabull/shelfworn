// SPDX-License-Identifier: GPL-3.0-or-later
import { register } from './bridge.mjs'
import { launchHelper } from './helper.mjs'

/** @type {(() => Promise<void>) | undefined} */
let close

/** @param {any} orca */
export default function activate(orca) {
  close = register(orca, launchHelper)
}

export async function deactivate() {
  await close?.()
  close = undefined
}