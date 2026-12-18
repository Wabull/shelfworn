// The graphics card is shared with other work on this PC: ask before using it.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const run = (/** @type {string} */ file, /** @type {string[]} */ args) => execFileSync(file, args, { encoding: 'utf8', windowsHide: true })

/** Megabytes in use on the card. */
export const cardMemory = () => Number(run('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits']).trim())

/** Why the card should be left alone now, or null when it is free. */
export function cardBusy() {
  if (existsSync(join(homedir(), '.config/escritorio/modo-juego.on'))) return 'game mode is on'
  if (/javaw\.exe/i.test(run('tasklist', ['/fi', 'imagename eq javaw.exe', '/nh']))) return 'javaw.exe is running'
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
