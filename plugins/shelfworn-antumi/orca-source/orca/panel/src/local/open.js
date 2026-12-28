// SPDX-License-Identifier: GPL-3.0-or-later
// Container-detection wrapper around upstream src/sounds/open.js that adds
// WebM/Matroska (EBML 0x1A45DFA3) support without editing upstream src/.

import { whole } from '../../../../src/sounds/bytes.js'
import { openSound as upstreamOpenSound } from '../../../../src/sounds/open.js'
import { openWebm } from './webm.js'

/** @param {import('../../../../src/sounds/bytes.js').Bytes} file @returns {Promise<import('../../../../src/sounds/bytes.js').Sound>} */
export async function openSound(file) {
  const head = await whole(file, 0, 4)
  if (head.length >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    const sound = await openWebm(file)
    if (!(sound.rate >= 3000 && sound.rate <= 768000 && sound.channels >= 1 && sound.channels <= 8)) {
      throw new Error('format')
    }
    return sound
  }
  return upstreamOpenSound(file)
}
