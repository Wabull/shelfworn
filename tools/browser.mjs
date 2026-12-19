// A browser for the tools: the installed Chrome, hidden, with a profile of its own, on a server of
// its own. Nothing here touches the person's browser or plays a sound.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import puppeteer from 'puppeteer-core'
import { createApp } from '../server/app.mjs'
import { openLibrary } from '../server/library/library.mjs'
import { waitForCard } from './card.mjs'
import { bringHere } from './https.mjs'

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'

/** The DJ as the tools see it: it answers, and nothing sounds. @param {{ tool: string }} call */
export const silentDj = async (call) => ({ status: 200, body: call.tool === 'now_playing' ? { data: { state: 'stopped', albumId: null } } : { data: { ok: true } } })

/** The collection of this PC, with an index of the tools' own: in stages/, which git does not see. */
async function realLibrary() {
  const library = await openLibrary({ data: fileURLToPath(new URL('../stages/library', import.meta.url)), before: join(process.env.LOCALAPPDATA || '', 'B-Side', 'cache', 'library.json') })
  await library.refresh()
  return library
}

/** @param {{ width: number, height: number, gpu: boolean | 'integrated', query?: string, ask?: typeof silentDj, output?: string, card?: () => Promise<number | null>, collection?: Parameters<typeof createApp>[0], library?: import('../server/library/library.mjs').Library, choose?: (title: string) => Promise<string | null>, scale?: number, more?: string[], outside?: string, first?: boolean, signature?: boolean, running?: number }} options `gpu`: the fast card, or the processor's own; `outside`: come by this name, as a telephone; `first`: there are no discs yet, so there is no scene to wait for; `signature`: let it play, as the tools do without it; `running`: the port of a server that is already there */
export async function openPage({ width, height, gpu, query = '', ask = silentDj, output = 'direct', card, collection, library: given, choose, scale = 1, more = [], outside, first = false, signature = false, running }) {
  // SHELFWORN_CARD=integrated leaves the fast card to whoever is using it.
  if (gpu && process.env.SHELFWORN_CARD === 'integrated') gpu = 'integrated'
  if (gpu === true) await waitForCard()
  const library = given ?? (collection || running ? undefined : await realLibrary())
  const server = createApp(collection ?? /** @type {NonNullable<typeof library>} */ (library), { library, choose, ask, output, card, outside, shrink: outside ? (await import('../server/shrink.mjs')).shrink : undefined })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(null)))
  const port = running ?? /** @type {import('node:net').AddressInfo} */ (server.address()).port
  const way = outside ? await bringHere(outside, port) : null
  const profile = await mkdtemp(join(tmpdir(), 'cds-3d-'))
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profile,
    defaultViewport: { width, height, deviceScaleFactor: scale, isMobile: Boolean(outside), hasTouch: Boolean(outside) },
    args: [...more, ...(way ? [`--host-resolver-rules=MAP ${outside} 127.0.0.1:${way.port}`, `--ignore-certificate-errors-spki-list=${way.key}`] : []), '--lang=en-US', '--mute-audio', '--autoplay-policy=no-user-gesture-required', ...(gpu ? ['--use-angle=d3d11', gpu === 'integrated' ? '--force_low_power_gpu' : '--force_high_performance_gpu', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'])]
  })
  const page = await browser.newPage()
  if (!signature) await page.evaluateOnNewDocument(() => sessionStorage.setItem('signed', '1'))
  page.on('console', (m) => m.type() === 'error' && console.error('page:', m.text()))
  /** @type {Promise<never>} */
  const broken = new Promise((_, reject) => page.on('pageerror', (e) => reject(new Error(`The page broke: ${e}`))))
  broken.catch((e) => console.error(String(e)))
  const close = async () => {
    // A hidden Chrome with a live WebGL page can ignore the polite request.
    await Promise.race([browser.close(), new Promise((resolve) => setTimeout(resolve, 4000))])
    browser.process()?.kill()
    way?.stop()
    server.close()
    server.closeAllConnections()
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
  }
  try {
    await page.goto(`${outside ? `https://${outside}` : `http://127.0.0.1:${port}`}/?${outside || /\blight\b|\bauto\b/.test(query) ? '' : 'full&'}${query}`)
    if (first) return { page, close, port, way, pid: Number(browser.process()?.pid) }
    await Promise.race([broken, page.waitForFunction(() => /** @type {any} */ (window).cds, { timeout: 60000 })])
    await page.evaluate(() => /** @type {any} */ (window).cds.freeze(true))
  } catch (error) {
    await close()
    throw error
  }
  return { page, close, port, way, pid: Number(browser.process()?.pid) }
}
