// The graphics card is shared with other work on this PC: ask before using it.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const run = (/** @type {string} */ file, /** @type {string[]} */ args) => execFileSync(file, args, { encoding: 'utf8', windowsHide: true })

/** Megabytes in use on the card. */
export const cardMemory = () => Number(run('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits']).trim())

/**
 * Megabytes of the card a browser holds, by its own count: what other programs do does not change it.
 * @param {number} pid the browser's
 */
export function browserMemory(pid) {
  const script = `$ids = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object ProcessId) + ${pid}
    (Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | Where-Object { $_.Name -match '^pid_([0-9]+)_' -and $ids -contains [int]$Matches[1] } | Measure-Object DedicatedUsage -Sum).Sum / 1MB`
  return Math.round(Number(run('powershell', ['-NoProfile', '-Command', script]).trim().replace(',', '.')))
}

/** Megabytes of the PC's memory a browser takes, with all its processes. @param {number} pid */
export function processMemory(pid) {
  const script = `$ids = @(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid}' | ForEach-Object ProcessId) + ${pid}; (Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB`
  return Math.round(Number(run('powershell', ['-NoProfile', '-Command', script]).trim().replace(',', '.')))
}

/**
 * Watches the whole card, five times a second, and ends the browser if all the programs together take more than `limit`.
 * @param {number} pid the browser's @param {number} [limit] megabytes
 */
export function watchCard(pid, limit = 4500) {
  /** @type {{ now: number, most: number, over: boolean, clock: number[], state: number[] }} each time it was looked at, `clock`: the card's, in MHz; `state`: how deep it sleeps, 0 awake to 8 */
  const seen = { now: 0, most: 0, over: false, clock: [], state: [] }
  const smi = spawn('nvidia-smi', ['--query-gpu=memory.used,clocks.gr,pstate', '--format=csv,noheader,nounits', '-lms', '200'], { windowsHide: true })
  smi.stdout.on('data', (data) => {
    const [used, clock, state] = String(data).trim().split('\n').pop()?.split(',').map((v) => Number(v.replace('P', ''))) ?? []
    seen.now = used
    seen.clock.push(clock)
    seen.state.push(state)
    seen.most = Math.max(seen.most, seen.now)
    if (seen.now <= limit || seen.over) return
    seen.over = true
    console.error(`STOPPED: ${seen.now} MB of the card in use`)
    run('taskkill', ['/pid', String(pid), '/t', '/f'])
  })
  return { seen, /** Starts counting the most again. */ again: () => (seen.most = seen.now), stop: () => smi.kill() }
}

/** Errors the card's driver has written down since a moment. @param {Date} since */
export function driverErrors(since) {
  const script = `@(Get-WinEvent -FilterHashtable @{ LogName='System'; ProviderName='nvlddmkm'; StartTime=[DateTime]::Parse('${since.toISOString()}') } -ErrorAction SilentlyContinue).Count`
  return Number(run('powershell', ['-NoProfile', '-Command', script]).trim())
}

/** Why the card should be left alone now, or null when it is free. */
export function cardBusy() {
  if (existsSync(join(homedir(), '.config/escritorio/modo-juego.on'))) return 'game mode is on'
  if (/javaw\.exe/i.test(run('tasklist', ['/fi', 'imagename eq javaw.exe', '/nh']))) return 'javaw.exe is running'
  // Off the mains the card runs at a tenth of its pace: whatever is measured then says nothing.
  const ask = `$b = @(Get-CimInstance Win32_Battery); if ($b.Count -and $b.BatteryStatus -notcontains 2) { 'battery' }; if (Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match 'Temp.cds-3d-' -and $_.CommandLine -match 'force_high_performance_gpu' }) { 'tool' }`
  const said = run('powershell', ['-NoProfile', '-Command', ask])
  if (said.includes('battery')) return 'the PC is on its battery'
  if (said.includes('tool')) return 'another tool is using it'
  const used = cardMemory()
  return used > 3200 ? `${used} MB of the card are in use` : null
}

/** Waits for the card, and says so; throws after `minutes`. */
export async function waitForCard(minutes = 8) {
  const until = Date.now() + minutes * 60000
  for (let said = ''; ; ) {
    const why = cardBusy()
    if (!why) return
    if (why !== said) console.log(`waiting: ${(said = why)}`)
    if (Date.now() > until) throw new Error(`The card stayed busy: ${why}`)
    await new Promise((resolve) => setTimeout(resolve, 5000))
  }
}
