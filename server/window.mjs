// The app's own window: Chrome or Edge without tabs, in a browser profile that only this app uses.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PROGRAMS } from './programs.mjs'

const PROFILE = join(process.env.LOCALAPPDATA || tmpdir(), 'cds-3d', 'browser')
/** @type {number | undefined} */
let browser

/** @param {string} address @param {string[]} [more] */
export function openWindow(address, more = []) {
  const program = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .flatMap((base) => (base ? [join(base, 'Google/Chrome/Application/chrome.exe'), join(base, 'Microsoft/Edge/Application/msedge.exe')] : []))
    .find(existsSync)
  if (!program) return console.log(`Open ${address}`)
  // Only a browser process of its own can ask for the fast card: on a laptop with two, pages are
  // drawn by the slow one, which takes a second a frame here.
  const child = spawn(program, [`--app=${address}`, `--user-data-dir=${PROFILE}`, '--force_high_performance_gpu', '--autoplay-policy=no-user-gesture-required', '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble', ...more], { detached: true, stdio: 'ignore' })
  child.unref()
  browser = child.pid
}

/** Chrome can stay behind after its last window, and then opens no more: it is told to go. */
export function closeBrowser() {
  if (!browser) return
  try {
    execFileSync(PROGRAMS.taskkill, ['/pid', String(browser), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
  } catch {
    // Already gone.
  }
}

/** One left over from a server that was cut short. Found by this app's profile, so it is never another Chrome. */
export function closeLeftover() {
  if (!existsSync(join(PROFILE, 'lockfile'))) return
  const script = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe' or Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*--user-data-dir=${PROFILE.replaceAll("'", "''")}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; exit 0`
  execFileSync(PROGRAMS.powershell, ['-NoProfile', '-Command', script], { stdio: 'ignore', windowsHide: true })
}
