// SPDX-License-Identifier: GPL-3.0-or-later
import { register } from './bridge.mjs'
import { launchHelper } from './helper.mjs'
import { libraryConfigFromEnv, localConfigDirFromEnv, registerLocal } from './local-bridge.mjs'
import { nuclearConfigFromEnv, registerNuclear } from './nuclear-bridge.mjs'
import { registerSpotube, spotubeConfigFromEnv } from './spotube-bridge.mjs'

let close
let closeLocal
let closeNuclear
let closeSpotube

export default function activate(orca) {
  // Nuclear & Spotube handlers initialize lazily on the first panel request and
  // never touch disk or localhost during activate().
  const nuclear = registerNuclear(orca, nuclearConfigFromEnv())
  closeNuclear = nuclear.dispose
  const spotube = registerSpotube(orca, spotubeConfigFromEnv())
  closeSpotube = spotube.dispose
  close = register(orca, launchHelper, {
    enrichState: nuclear.enrichSmtcState,
    resolveFallbackArtwork: nuclear.resolveFallbackArtwork
  })
  // The local library handlers never launch the native Windows-session helper;
  // it starts only on an explicit snapshot request from the Now Playing panel.
  closeLocal = registerLocal(orca, {
    ...libraryConfigFromEnv(),
    configDir: localConfigDirFromEnv()
  })
}

export async function deactivate() {
  await closeLocal?.()
  closeLocal = undefined
  await close?.()
  close = undefined
  await closeNuclear?.()
  closeNuclear = undefined
  await closeSpotube?.()
  closeSpotube = undefined
}
