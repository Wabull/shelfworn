// What is in the music's folders: names, sizes and dates. No file is opened here, so none that lies
// only in the cloud is downloaded; which ones do is found out too, and nobody opens them later.
import { spawn } from 'node:child_process'
import { access, readdir, stat } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { pathKey } from './model.mjs'
import { isAudio } from './tags.mjs'

/** @typedef {import('./model.mjs').FileRecord} FileRecord */

const IMAGE = /^\.(jpe?g|png|webp)$/i
const SKIP = /^(\$recycle\.bin|system volume information|windows|program files.*|programdata|appdata|node_modules|\..*)$/i
const AT_ONCE = 8 // folders looked into at the same time
/** Offline, or to be brought on opening or on reading. */
const IN_CLOUD = 0x1000 | 0x40000 | 0x400000

/** @param {string} path @returns {'audio' | 'image' | 'cue' | null} */
const kindOf = (path) => (isAudio(path) ? 'audio' : IMAGE.test(extname(path)) ? 'image' : extname(path).toLowerCase() === '.cue' ? 'cue' : null)

/** Runs a piece of PowerShell; what it wrote by then if it takes too long. @param {string} script @param {{ input?: string, ms?: number, sta?: boolean }} [how] @returns {Promise<{ text: string, whole: boolean }>} */
export function powershell(script, { input = '', ms = 60000, sta = false } = {}) {
  return new Promise((resolve) => {
    const utf8 = '[Console]::OutputEncoding = [Console]::InputEncoding = New-Object Text.UTF8Encoding $false; '
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', ...(sta ? ['-STA'] : []), '-Command', utf8 + script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    /** @type {Buffer[]} */
    const parts = []
    const done = (/** @type {boolean} */ whole) => {
      clearTimeout(timer)
      resolve({ text: Buffer.concat(parts).toString('utf8'), whole })
    }
    const timer = setTimeout(() => {
      child.kill()
      done(false)
    }, ms)
    child.stdout.on('data', (d) => parts.push(d))
    child.on('error', () => done(false))
    child.on('close', (code) => done(code === 0))
    child.stdin.on('error', () => {}) // it left before reading
    child.stdin.end(input)
  })
}

/** Windows' own marks on some files, without opening them: null where it does not say. @param {string[]} paths @returns {Promise<(number | null)[]>} */
async function marksOf(paths) {
  if (process.platform !== 'win32') return paths.map(() => 0)
  const { text } = await powershell('while ($null -ne ($p = [Console]::In.ReadLine())) { try { [int][IO.File]::GetAttributes($p) } catch { "x" } }', { input: paths.join('\n') + '\n', ms: 120000 + paths.length * 20 })
  const lines = text.split(/\r?\n/)
  return paths.map((_, i) => (/^\d+$/.test(lines[i] ?? '') ? Number(lines[i]) : null))
}

export const isThere = (/** @type {string} */ path) => access(path).then(() => true, () => false)

/**
 * Goes through a folder and all inside it.
 * @param {string} root
 * @param {{ onFolder?: (files: number) => void, stopped?: () => boolean, marks?: typeof marksOf }} [how]
 * @returns {Promise<{ files: FileRecord[], closed: string[], away: boolean }>} `closed`: folders that could not be read; `away`: the folder itself is not there
 */
export async function scanFolder(root, { onFolder = () => {}, stopped = () => false, marks = marksOf } = {}) {
  /** @type {FileRecord[]} */
  const files = []
  /** @type {string[]} */
  const closed = []
  const suspects = /** @type {FileRecord[]} */ ([])
  const seen = new Set([pathKey(root)])
  let away = false
  const look = async (/** @type {string} */ dir) => {
    const inside = await readdir(dir, { withFileTypes: true }).catch(async (error) => {
      if (dir === root && (error.code === 'ENOENT' || !(await isThere(root)))) away = true
      else closed.push(dir)
      return []
    })
    /** @type {string[]} */
    const deeper = []
    await Promise.all(inside.map(async (entry) => {
      const path = join(dir, entry.name)
      const kind = kindOf(path)
      if (entry.isDirectory()) return void (SKIP.test(entry.name) || deeper.push(path))
      // OneDrive's files and folders look like links: only what they are says it.
      if (!kind && !entry.isSymbolicLink()) return
      const info = await stat(path).catch(() => null)
      if (info?.isDirectory()) return void (SKIP.test(entry.name) || deeper.push(path))
      if (!info?.isFile() || !kind) return
      /** @type {FileRecord} */
      const file = { path, root, size: info.size, mtime: Math.round(info.mtimeMs), kind }
      // On this PC's own disks a file without room of its own is in the cloud; small ones and some network drives say so too.
      if (info.size > 0 && info.blocks === 0) suspects.push(file)
      files.push(file)
    }))
    onFolder(files.length)
    return deeper
  }
  let next = [root]
  // Each level, some at a time. A folder that leads back to one already seen ends there: its path only grows so far.
  for (let depth = 0; next.length && depth < 24 && !stopped(); depth++) {
    const level = next
    next = []
    for (let i = 0; i < level.length && !stopped(); i += AT_ONCE) {
      for (const found of await Promise.all(level.slice(i, i + AT_ONCE).map(look))) {
        for (const dir of found) {
          const key = pathKey(dir)
          if (seen.has(key)) continue
          seen.add(key)
          next.push(dir)
        }
      }
    }
  }
  for (let i = 0; i < suspects.length && !stopped(); i += 2000) {
    const some = suspects.slice(i, i + 2000)
    const said = await marks(some.map((f) => f.path))
    // Without an answer it counts as in the cloud: the worst is a track that does not sound, never a download.
    some.forEach((f, k) => Object.assign(f, said[k] === null || Number(said[k]) & IN_CLOUD ? { cloud: true } : { sure: true }))
  }
  // Its cable was pulled half way: half a disk is not what there is.
  if (!away && !(await isThere(root))) away = true
  if (away) return { files: [], closed: [], away }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { files, closed, away }
}

// --- Where somebody may keep their music ------------------------------------------------------------------

const MUSICAL = '(?i)m[uú]sic|musik|musique|muziek|flac|hi-?res|hi-?fi|lossless|\\bdsd|sacd|discos|\\bcds?\\b|[aá]lbum'

/** Windows' own music folder, and those at the root of a disk named like one. @returns {Promise<string[]>} */
export async function likelyFolders() {
  const { text } = await powershell(`[Environment]::GetFolderPath('MyMusic')
foreach ($d in [IO.DriveInfo]::GetDrives()) { if ($d.IsReady -and $d.DriveType -ne 'CDRom') { foreach ($f in [IO.Directory]::EnumerateDirectories($d.Name)) { if ([IO.Path]::GetFileName($f) -match '${MUSICAL}') { $f } } } }`, { ms: 8000 })
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
}

/**
 * About how many discs a folder has: the folders with music, where CD1 and CD2 are one. Only names are read.
 * @param {string} root @param {number} [ms] after which it says what it has @returns {Promise<{ discs: number, more: boolean }>}
 */
export async function countDiscs(root, ms = 4000) {
  const until = performance.now() + ms
  const discs = new Set()
  const next = [root]
  while (next.length && performance.now() < until) {
    const found = await Promise.all(next.splice(0, AT_ONCE).map(async (dir) => {
      const inside = await readdir(dir, { withFileTypes: true }).catch(() => [])
      if (inside.some((e) => !e.isDirectory() && isAudio(e.name))) discs.add(pathKey(/^(cd|dis[ck]|disco)[\s._-]*\d/i.test(basename(dir)) ? join(dir, '..') : dir))
      // A link to a folder, or one of OneDrive's, has no kind of file in its name.
      return inside.filter((e) => (e.isDirectory() || (e.isSymbolicLink() && !kindOf(e.name) && !extname(e.name))) && !SKIP.test(e.name)).map((e) => join(dir, e.name))
    }))
    next.push(...found.flat())
    if (discs.size > 20000) break
  }
  return { discs: discs.size, more: next.length > 0 }
}

/** @returns {Promise<{ path: string, discs: number, more: boolean }[]>} the ones with music first */
export async function findFolders(likely = likelyFolders) {
  const paths = [...new Map((await likely()).map((p) => [pathKey(p), p])).values()]
  const found = await Promise.all(paths.map(async (path) => ({ path, ...(await countDiscs(path)) })))
  return found.sort((a, b) => b.discs - a.discs)
}

/** Windows' own window to choose a folder. @param {string} title @returns {Promise<string | null>} */
export async function chooseFolder(title) {
  const { text } = await powershell(`$t = [Console]::In.ReadLine(); Add-Type -AssemblyName System.Windows.Forms
$top = New-Object Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false }
$d = New-Object Windows.Forms.FolderBrowserDialog -Property @{ Description = $t; ShowNewFolderButton = $false }
if ($d.ShowDialog($top) -eq 'OK') { $d.SelectedPath }`, { input: `${title}\n`, ms: 10 * 60000, sta: true })
  return text.trim() || null
}
