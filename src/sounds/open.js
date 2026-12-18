// Any file the page can play, by what its first bytes say and not by its name.
import { text, whole } from './bytes.js'
import { openFlac } from './flac.js'
import { aacFrame, openFrames } from './frames.js'
import { openMp4 } from './mp4.js'
import { openOgg } from './ogg.js'
import { openPcm } from './pcm.js'

/** @param {import('./bytes.js').Bytes} file @returns {Promise<import('./bytes.js').Sound>} */
export async function openSound(file) {
  let start = 0
  let head = await whole(file, 0, 16)
  if (!head.length) throw new Error('empty_file')
  // Names and a cover can come first, whatever the sound is.
  while (text(head, 0, 3) === 'ID3') {
    start += 10 + head.subarray(6, 10).reduce((size, b) => size * 128 + (b & 127), 0) + (head[5] & 16 ? 10 : 0)
    head = await whole(file, start, 16)
  }
  const front = text(head, 0, 4)
  if (front === 'fLaC') return openFlac(start ? { total: file.total - start, read: (from, size) => file.read(from + start, size) } : file)
  if (front === 'OggS') return openOgg(file)
  if (/^(RIFF|RF64|BW64|FORM)$/.test(front)) return openPcm(file)
  if (text(head, 4, 8) === 'ftyp') return openMp4(file)
  return openFrames(file, start, aacFrame(head, 0) ? 'aac' : 'mp3')
}
