// SPDX-License-Identifier: GPL-3.0-or-later
import { localDirectPlayer } from 'shelfworn:direct'
import { runFeeder } from 'shelfworn:feeder'
import { reelProcessor } from 'shelfworn:reel'
import { audioErrorResponse, parseClampedRangeHeader, rangeOf, readRangeThrough, responseLike, MAX_FETCH_RANGE_BYTES } from 'shelfworn:protocol'

function feederFor(bridge) {
  const { port1, port2 } = new MessageChannel()
  let abort = new AbortController()
  let reelPort
  runFeeder({
    addEventListener: (...args) => port2.addEventListener(...args),
    postMessage: data => port2.postMessage(data),
    fetch: async (path, options) => {
      const track = /^\/api\/audio\/(st:[^/?#]+)$/.exec(path)
      if (!track) return bridge.localFetch(path, { ...options, signal: abort.signal })
      try {
        const { offset, length } = parseClampedRangeHeader(rangeOf(options), MAX_FETCH_RANGE_BYTES)
        const result = await readRangeThrough((id, at, take, { signal }) =>
          bridge.spotubeAudio(id.slice(3), at, take, { signal }), track[1], offset, length, { signal: abort.signal })
        return responseLike({ status: 206, bytes: result.bytes, headers: {
          'content-type': result.type,
          'content-length': String(result.bytes.length),
          'content-range': 'bytes ' + offset + '-' + (offset + result.bytes.length - 1) + '/' + result.total
        } })
      } catch (error) {
        return audioErrorResponse(error)
      }
    }
  })
  port1.start()
  port2.start()
  return {
    addEventListener: (...args) => port1.addEventListener(...args),
    postMessage(data, transfer) {
      if (data.quit || data.run) {
        abort.abort()
        abort = new AbortController()
      }
      if (data.reel) {
        reelPort?.close()
        reelPort = data.reel
      }
      port1.postMessage(data, transfer)
    },
    terminate() {
      abort.abort()
      port2.dispatchEvent(new MessageEvent('message', { data: { quit: true } }))
      port1.close()
      port2.close()
      reelPort?.close()
    }
  }
}

function makeReel(context) {
  // Frame pages cannot run Workers or AudioWorklets under the released page policy.
  // Run the original reel in a bounded Web Audio callback with its original 128-frame quanta.
  const node = context.createScriptProcessor(1024, 0, 2)
  const { port1, port2 } = new MessageChannel()
  const reel = reelProcessor(context.sampleRate, port2)
  node.port = port1
  node.onaudioprocess = ({ outputBuffer }) => {
    const left = outputBuffer.getChannelData(0)
    const right = outputBuffer.getChannelData(1)
    for (let at = 0; at < left.length; at += 128) {
      reel.process([], [[left.subarray(at, at + 128), right.subarray(at, at + 128)]])
    }
  }
  context.addEventListener('statechange', () => {
    if (context.state === 'closed') {
      node.onaudioprocess = null
      port1.close()
      port2.close()
      reel.feeder?.close()
    }
  })
  return node
}

export function createLocalPlayer({ bridge, listener }) {
  const player = localDirectPlayer(listener, { createFeeder: () => feederFor(bridge),
    localFetch: bridge.localFetch, reelUrl: 'in-frame', makeReel })
  return { player, dispose: () => player.dispose() }
}
