// Made-up collections of any size, for the tools: discs in a folder, with covers and no sound.
import { link, mkdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { flacFile } from './made.mjs'
import { cover } from './pretend.mjs'

/** A folder with `n` discs inside `root`, made only once. @param {string} root @param {number} n @param {number} tracks each one's @returns {Promise<string>} */
export async function manyDiscs(root, n, tracks) {
  const music = join(root, `music-${n}`)
  const whole = join(root, `music-${n}.whole`)
  if (await stat(whole).catch(() => null)) return music
  await mkdir(music, { recursive: true })
  const covers = await Promise.all(Array.from({ length: 12 }, async (_, i) => {
    const path = join(root, `cover-${i}.png`)
    await writeFile(path, cover(i))
    return path
  }))
  for (let i = 0; i < n; i++) {
    const artist = `${'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.floor(i / 3) % 26]}omebody ${Math.floor(i / 3) + 1}`
    const dir = join(music, artist, `${1960 + (i % 60)} - Record number ${i + 1}`)
    await mkdir(dir, { recursive: true })
    await link(covers[i % 12], join(dir, 'cover.png')).catch((error) => error.code === 'EEXIST' || Promise.reject(error))
    // As long as what is read of a real one; the rest would never be looked at.
    await Promise.all(Array.from({ length: tracks }, (_, k) => writeFile(join(dir, `${k + 1} Song.flac`), Buffer.concat([flacFile({ title: `Song ${k + 1}`, artist, album: `Record number ${i + 1}`, number: k + 1, year: 1960 + (i % 60) }), Buffer.alloc(16384)]))))
  }
  await writeFile(whole, '')
  return music
}
