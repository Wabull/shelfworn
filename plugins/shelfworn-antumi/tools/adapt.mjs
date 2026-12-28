import { readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { orca, project, scratch } from './host.mjs'

export function replace(source, before, after) {
  const start = source.indexOf(before)
  if (start < 0 || source.indexOf(before, start + before.length) >= 0) {
    throw new Error('Expected exactly one Orca adapter anchor: ' + before)
  }
  return source.slice(0, start) + after + source.slice(start + before.length)
}

const panel = 'orca/panel/src/'
const patches = {
  'src/stage.js': source => replace(
    replace(source, "import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'", "import { loadModel } from 'shelfworn:models-loader'"),
    'new GLTFLoader().loadAsync(file)', 'loadModel(file)'
  ),
  'orca/worker/spotube-bridge.mjs': source => {
    let patched = "import { setTimeout as pause } from 'node:timers/promises'\n" + source
    patched = replace(patched, 'createSpotubeWsClient({ baseUrl: resolvedUrl, WebSocketImpl })',
      "createSpotubeWsClient({ baseUrl: resolvedUrl, WebSocketImpl, deviceId: 'shelfworn-antumi', deviceName: 'Shelfworn (Antumi)' })")
    patched = replace(patched, '      ws.ensureConnected()',
      '      ws.ensureConnected()\n      if (config.oneShot) {\n        const deadline = performance.now() + 1200\n        while (!ws.state.paired && !ws.state.waitingForPermission && performance.now() < deadline) await pause(30, undefined, { signal })\n      }')
    patched = replace(patched, '    const sent = ws.sendCommand(cmd)', `    const sent = (!config.oneShot || ws.state.paired) && ws.sendCommand(cmd)
    if (action === 'pause' && input.confirmPaused === true) {
      const deadline = performance.now() + 750
      while (sent && ws.state.paired && ws.state.playerState?.isPlaying !== false && performance.now() < deadline) {
        await pause(30, undefined, { signal })
      }
      return { ok: sent && ws.state.paired && ws.state.playerState?.isPlaying === false,
        paired: ws.state.paired, waitingForPermission: ws.state.waitingForPermission }
    }`)
    return replace(patched, "['value', 'index', 'playlistId']", "['value', 'index', 'playlistId', 'confirmPaused']")
  },
  'orca/worker/local-library.mjs': source => replace(source, '    folderTrouble,', '    folderTrouble,\n    closedFolders: folderStatus?.closed ?? 0,'),
  'orca/worker/local-bridge.mjs': source => {
    let patched = replace(source, '  clearSavedLibraryConfig, createLocalLibrary,', '  createLocalLibrary,')
    patched = replace(patched,
      'MAX_TRANSFER_BYTES, pickLibraryFolder, readSavedLibraryConfig, validateLibraryFolder, writeSavedLibraryConfig',
      'MAX_TRANSFER_BYTES, pickLibraryFolder, validateLibraryFolder')
    patched = replace(patched, "} from './local-library.mjs'",
      "} from './local-library.mjs'\nimport { assertFolder, clearSavedLibraryConfig, identifyFolder, readSavedLibraryConfig, writeSavedLibraryConfig } from 'shelfworn:folder-identity'")
    patched = replace(patched, 'async function openSavedFolder(savedPath)', 'async function openSavedFolder(savedPath, identity)')
    patched = replace(patched, 'const validated = await validateLibraryFolder(savedPath, { protectedDirs })',
      "const validated = await validateLibraryFolder(savedPath, { protectedDirs })\n      await assertFolder(savedPath, identity)")
    const indexPath = "const indexDir = join(configDir, 'index')"
    if (patched.split(indexPath).length !== 3) throw new Error('Orca library index anchors changed')
    patched = patched.replace(indexPath, "const indexDir = join(configDir, 'index', identity)")
    patched = replace(patched, indexPath, "const identity = await identifyFolder(validated.root)\n      const indexDir = join(configDir, 'index', identity)")
    patched = replace(patched, 'const all = await lib.albums()\n      const boundedList = boundAlbums(all)\n      activeLibrary = lib\n      activeMode = \'folder\'',
      'const all = await lib.albums()\n      await assertFolder(savedPath, identity)\n      const boundedList = boundAlbums(all)\n      activeLibrary = lib\n      activeMode = \'folder\'')
    patched = replace(patched, 'await writeSavedLibraryConfig(configDir, validated.root)',
      'try {\n        await writeSavedLibraryConfig(configDir, validated.root, identity)\n      } catch (error) {\n        await nextLib.dispose?.()\n        throw error\n      }')
    const diagnosis = "activeError = all.length > 0 ? null : 'folder_empty'"
    for (const name of ['lib', 'nextLib']) {
      const state = `activeLibrary = ${name}\n      activeMode = 'folder'\n      activeFolderPath = validated.root\n      activeAlbumCount = all.length\n      activeTruncated = boundedList.truncated\n      activeStatus = all.length > 0 ? 'ready' : 'empty'\n      ${diagnosis}`
      patched = replace(patched, state, state.replace(diagnosis,
        `activeError = ${name}.closedFolders > 0 ? 'folder_partial_scan' : all.length > 0 ? null : 'folder_empty'`))
    }
    return replace(patched, 'const saved = await readSavedLibraryConfig(configDir)\n          if (saved.folderPath && configDir) {\n            await openSavedFolder(saved.folderPath)',
      "const saved = await readSavedLibraryConfig(configDir).catch(error => ({ error }))\n          if (saved.error) {\n            activeStatus = 'unreadable'\n            activeError = saved.error.message\n          } else if (saved.folderPath && configDir) {\n            await openSavedFolder(saved.folderPath, saved.identity)")
  },
  [panel + 'shell/main.js']: source => {
    const end = source.indexOf('// Auto-mount when loaded')
    if (end < 0) throw new Error('Orca panel mount anchor changed')
    let patched = source.slice(0, end)
    patched = replace(patched, 'nuclearPollMs = NUCLEAR_POLL_MS', 'nuclearPollMs = NUCLEAR_POLL_MS, restore = {}, save = () => {}')
    patched = replace(patched, "let currentViewId = viewOf('cascade').id", "let currentViewId = viewOf(restore.view ?? 'cascade').id")
    patched = replace(patched, 'let soundLevel = 0.8\n  let soundMuted = false',
      'let soundLevel = restore.level ?? 0.8\n  let soundMuted = Boolean(restore.muted)')
    patched = replace(patched, 'const disposeHolidayCard = mountHolidayCard(rootEl)',
      "let greetingDismissed = restore.greetingDismissed === true\n  const disposeHolidayCard = mountHolidayCard(rootEl, { storage: {\n    getItem: () => greetingDismissed ? '1' : null,\n    setItem: () => { greetingDismissed = true }\n  } })")
    patched = replace(patched, 'let disposed = false', 'let disposed = false\n  let readyToSave = false')
    patched = replace(patched, '    const item = getFocusedCase()\n    const isPlaying', '    saveShelf()\n    const item = getFocusedCase()\n    const isPlaying')
    patched = replace(patched, '  progressTimer = setInterval(() => {',
      "  if (restore.filter) setFilter(restore.filter)\n" +
      '  const prior = composed.cases.findIndex(item => item.id === restore.focus)\n' +
      '  if (prior >= 0) {\n    focusCaseAt(prior, { open: restore.open })\n' +
      '    if (restore.open) await syncFocusedVisuals()\n' +
      '    if (Number.isSafeInteger(restore.row) && restore.row >= 0 && restore.row < activeTracks.length) selectedRow = restore.row\n' +
      '  }\n  readyToSave = true\n\n' +
      "  function saveShelf() {\n    if (!readyToSave || disposed) return\n    save({ filter: activeFilter, focus: focusedId, open: opened, row: selectedRow, view: currentViewId, level: soundLevel, muted: soundMuted, greetingDismissed })\n  }\n\n" +
      '  progressTimer = setInterval(() => {\n    saveShelf()')
    patched = replace(patched, '      await teardownLocalAudio()\n      await localBridge.resetFolder()', '      await localBridge.resetFolder()\n      await teardownLocalAudio()')
    patched = replace(patched, "  let noticeText = ''", "  let noticeText = ''\n  let folderNotice = ''")
    patched = replace(patched, '      localConfig = cfg\n      if', `      localConfig = cfg
      folderNotice = cfg.error === 'folder_partial_scan'
        ? 'Some folders could not be scanned. Previously indexed items are still listed.'
        : cfg.error ? mapFolderError({ message: cfg.error }) : ''
      if`)
    patched = replace(patched, "      await localBridge.resetFolder()\n      await teardownLocalAudio()", "      await localBridge.resetFolder()\n      folderNotice = ''\n      await teardownLocalAudio()")
    patched = replace(patched, 'noticeEl.hidden = !noticeText\n    noticeEl.textContent = noticeText',
      'noticeEl.textContent = noticeText || folderNotice\n    noticeEl.hidden = !noticeEl.textContent')
    patched = replace(patched, "        if (cfg.status !== 'ready' && cfg.error) {\n          noticeText = mapFolderError({ message: cfg.error })\n        }\n", '')
    patched = replace(patched, '  async function toggleSpotubeScratchDeck', `  async function spotubeCommand(input) {
    const result = await requestFn?.('spotube.control', input).catch(() => null)
    if (result?.ok === true) return true
    noticeText = result?.waitingForPermission
      ? 'Approve Shelfworn in Spotube to use its controls.'
      : input.confirmPaused ? 'Scratch Deck needs Spotube to confirm it is paused.' : 'Could not reach Spotube Connect API.'
    if (!disposed) renderUI()
    return false
  }

  async function toggleSpotubeScratchDeck`)
    patched = replace(patched, "    if (requestFn) {\n      await requestFn('spotube.control', { action: 'pause' }).catch(() => {})\n    }", `    if (!await spotubeCommand({ action: 'pause', confirmPaused: true }) || disposed || getFocusedCase()?.id !== item.id) return`)
    patched = replace(patched, "        if (requestFn) await requestFn('spotube.control', { action: 'pause' }).catch(() => {})", `        if (!await spotubeCommand({ action: 'pause', confirmPaused: true }) || disposed || getFocusedCase()?.id !== item.id) return`)
    for (const input of [
      "{ action: 'playIndex', index: item.queueIndex }",
      "{ action: 'playIndex', index: queuedMatch.index }",
      "{ action: 'playPlaylist', playlistId: item.playlistId }"
    ]) {
      const indent = input.includes('item.queueIndex') ? '        ' : '          '
      patched = replace(patched, `await requestFn('spotube.control', ${input}).catch(() => {\n${indent}  noticeText = 'Could not reach Spotube Connect API.'\n${indent}})`,
        `if (!await spotubeCommand(${input})) return`)
    }
    for (const action of ['play', 'pause']) {
      patched = replace(patched, `await requestFn('spotube.control', { action: '${action}' }).catch(() => {})`,
        `if (!await spotubeCommand({ action: '${action}' })) return`)
    }
    return replace(patched, '  function onUnload() {\n    void dispose()', '  function onUnload() {\n    saveShelf()\n    void dispose()')
  },
  [panel + 'local/direct.js']: source => {
    let patched = replace(source, '  reelUrl,\n  doc', '  reelUrl,\n  makeReel,\n  doc')
    patched = replace(patched, '    await context.audioWorklet.addModule(reelUrl)', '    const node = makeReel(context)')
    patched = replace(patched, "    const node = new AudioWorkletNode(context, 'reel', { numberOfInputs: 0, outputChannelCount: [2] })\n", '')
    return replace(patched, '    if (data.start) {', '    if (data.session !== session || !tape || disposed) return\n    if (data.start) {')
  },
  'src/players/feeder.js': source => replace(
    source, 'let session = 0', 'export function runFeeder({ fetch, addEventListener, postMessage }) {\nlet session = 0'
  ) + '\n}\n',
  'src/players/reel.js': source => replace(replace(replace(
    source, 'const FOLLOW = ', 'export function reelProcessor(sampleRate, port) {\nconst FOLLOW = '
  ), 'export class Reel extends AudioWorkletProcessor', 'class Reel'), '    super()', '    this.port = port'
  ).replace("registerProcessor('reel', Reel)", 'return new Reel()\n}'),
  'server/library/online.mjs': source => replace(
    source, "JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))", '{ version: "0.4.0" }'
  )
}

const imports = {
  'shelfworn:models': join(scratch, 'models.mjs'),
  'shelfworn:models-loader': join(project, 'src/models.js'),
  'shelfworn:shell': join(orca, panel, 'shell/main.js'),
  'shelfworn:direct': join(orca, panel, 'local/direct.js'),
  'shelfworn:protocol': join(orca, panel, 'local/protocol.js'),
  'shelfworn:feeder': join(orca, 'src/players/feeder.js'),
  'shelfworn:reel': join(orca, 'src/players/reel.js'),
  'shelfworn:folder-identity': join(project, 'src/folder-identity.mjs'),
  'shelfworn:local': join(orca, 'orca/worker/local-bridge.mjs'),
  'shelfworn:local-library': join(orca, 'orca/worker/local-library.mjs'),
  'shelfworn:loopback': join(orca, 'orca/worker/nuclear.mjs'),
  'shelfworn:nuclear': join(orca, 'orca/worker/nuclear-bridge.mjs'),
  'shelfworn:spotube': join(orca, 'orca/worker/spotube-bridge.mjs'),
  'shelfworn:state': join(orca, panel, 'now-playing/state-model.js')
}

export const orcaAdapter = {
  name: 'shelfworn-orca-adapter',
  setup(builder) {
    builder.onResolve({ filter: /^shelfworn:/ }, ({ path }) => ({ path: imports[path] }))
    builder.onResolve({ filter: /^(?:\.\/mp4|\.\.\/sounds\/open)\.js$/ }, ({ path, importer }) => {
      const name = relative(orca, importer).replaceAll('\\', '/')
      if (name === 'src/sounds/open.js' && path === './mp4.js') return { path: join(orca, panel, 'local/fmp4.js') }
      if (name === 'src/players/feeder.js' && path === '../sounds/open.js') return { path: join(orca, panel, 'local/open.js') }
    })
    builder.onLoad({ filter: /\.(?:js|mjs)$/ }, async ({ path }) => {
      const patch = patches[relative(orca, path).replaceAll('\\', '/')]
      if (patch) return { contents: patch(await readFile(path, 'utf8')), loader: 'js' }
    })
  }
}
