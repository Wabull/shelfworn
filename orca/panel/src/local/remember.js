// SPDX-License-Identifier: GPL-3.0-or-later
// How the shelf was left: view, sort order, case style and volume. "whenHidden": "keep" holds
// them while Orca is open; without this every new start begins again, at 80% volume.
// Kept in the page's own storage; where that is not allowed, the panel only forgets.

import { ORDERS } from '../../../../src/order.js'
import { SKINS } from '../../../../src/skin.js'
import { VIEWS } from '../../../../src/views/index.js'

export const REMEMBER_KEY = 'shelfworn.orca.local'

/** @returns {{ view?: string, order?: string, skin?: string, volume?: number, muted?: boolean }} only what is still valid */
export function recall() {
  let kept
  try {
    kept = JSON.parse(globalThis.localStorage?.getItem(REMEMBER_KEY) ?? 'null')
  } catch {
    return {}
  }
  if (!kept || typeof kept !== 'object') return {}
  return {
    ...(VIEWS.some(({ id }) => id === kept.view) ? { view: kept.view } : {}),
    ...(ORDERS.includes(kept.order) ? { order: kept.order } : {}),
    ...(SKINS.includes(kept.skin) ? { skin: kept.skin } : {}),
    ...(typeof kept.volume === 'number' && kept.volume >= 0 && kept.volume <= 1 ? { volume: kept.volume } : {}),
    ...(typeof kept.muted === 'boolean' ? { muted: kept.muted } : {})
  }
}

/** @param {{ view: string, order: string, skin: string, volume: number, muted: boolean }} state */
export function remember(state) {
  try {
    globalThis.localStorage?.setItem(REMEMBER_KEY, JSON.stringify(state))
  } catch {
    // Storage may be full or forbidden: nothing is lost but the memory of it.
  }
}
