// The made-up song of the tests of the disc on Android, in each format a telephone plays: on the left the same note all
// the time, on the right one that climbs. How high each is heard says how fast it is played, and from where.
//
//   node tools/android-tones.mjs      (needs ffmpeg; writes android/app/build/generated/tones/)
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const out = fileURLToPath(new URL('../android/app/build/generated/tones/', import.meta.url))
// As in android/app/src/sharedTest/java/dev/shelfworn/android/Tones.kt
const song = 'aevalsrc=0.25*sin(2*PI*1000*t)|0.25*sin(2*PI*(400*t+20*t*t)):s=44100:d=30:c=stereo'
const HOW = {
  // Of a changing size, which is the hard one: its places are only guessed.
  mp3: ['-c:a', 'libmp3lame', '-q:a', '1', '-joint_stereo', '0'],
  m4a: ['-c:a', 'aac', '-b:a', '256k'],
  ogg: ['-c:a', 'libvorbis', '-q:a', '7'],
  opus: ['-c:a', 'libopus', '-b:a', '256k'],
  flac: ['-c:a', 'flac', '-sample_fmt', 's16'],
  wav: ['-c:a', 'pcm_s16le']
}
/** The same song cut in three, as an album where one follows another: one file each. */
const CUTS = [0, 9, 18, 27]
await mkdir(out, { recursive: true })
await Promise.all(Object.entries(HOW).flatMap(([end, how]) => [0, 1, 2].map((n) => run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `${song},atrim=${CUTS[n]}:${CUTS[n + 1]},asetpts=PTS-STARTPTS`, ...how, join(out, `part${n}.${end}`)]))))
await Promise.all(Object.entries(HOW).map(([end, how]) => run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', song, ...how, join(out, `tones.${end}`)])))
console.log(`ok  ${Object.keys(HOW).join(', ')} in ${out}`)
