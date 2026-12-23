// Serves the standalone DJ disc feel prototype (tools/dj-feel.html), or records a deterministic
// demo video showing touch brake, baby scratch, small & strong backspin, forward flick and off-disc orbit.
//
//   node tools/dj-feel.mjs [--port 0] [--open]
//   node tools/dj-feel.mjs --record [--out tools/dj-feel-demo.mp4] [--fps 60] [--size 960x600] [--gpu]
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import puppeteer from 'puppeteer-core'
import { CHROME, FAST_CARD, onlyHere } from './browser.mjs'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
/** @type {Record<string, string>} */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp4': 'video/mp4'
}

/** Starts a minimal local static server rooted at the repository so ES modules load cleanly. @param {number} port */
async function startServer(port = 0) {
  const server = createServer(async (req, res) => {
    try {
      const clean = (req.url ?? '/').split('?')[0]
      const rel = clean === '/' ? '/tools/dj-feel.html' : clean
      const file = resolve(ROOT, '.' + rel)
      if (!file.startsWith(ROOT)) {
        res.writeHead(403).end('Forbidden')
        return
      }
      const data = await readFile(file)
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
      res.end(data)
    } catch {
      res.writeHead(404).end('Not found')
    }
  })
  await new Promise((done) => server.listen(port, '127.0.0.1', () => done(null)))
  const addr = /** @type {import('node:net').AddressInfo} */ (server.address())
  return { server, url: `http://127.0.0.1:${addr.port}/tools/dj-feel.html` }
}

/**
 * Records a deterministic 12-second demo of every DJ feel gesture into an H.264 MP4.
 * @param {{ out: string, fps: number, width: number, height: number, gpu: boolean, shotsDir: string | null }} cfg
 */
async function record({ out, fps, width, height, gpu, shotsDir }) {
  if (existsSync('C:/Users/isaia/.config/escritorio/modo-juego.on')) {
    throw new Error('modo-juego.on is active; skipping heavy recording.')
  }
  const { server, url } = await startServer(0)
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    defaultViewport: { width, height, deviceScaleFactor: 1 },
    args: [
      onlyHere(),
      '--lang=en-US',
      '--mute-audio',
      ...(gpu ? FAST_CARD : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-gpu-compositing'])
    ]
  })
  const page = await browser.newPage()
  /** @type {Error | null} */
  let pageErr = null
  page.on('pageerror', (e) => { pageErr = e instanceof Error ? e : new Error(String(e)) })

  const ff = spawn('ffmpeg', [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'png',
    '-r', String(fps),
    '-i', '-',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-crf', '23',
    '-preset', 'medium',
    '-movflags', '+faststart',
    resolve(ROOT, out)
  ], { stdio: ['pipe', 'ignore', 'pipe'] })

  let ffErr = ''
  ff.stderr.on('data', (chunk) => { ffErr += String(chunk) })

  try {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => Boolean(/** @type {any} */ (window).djFeel))
    await page.evaluate(() => {
      const api = /** @type {any} */ (window).djFeel
      api.freeze(true)
      // Recorder-only subtle touch indicator (not part of tools/dj-feel.html).
      const dot = document.createElement('div')
      dot.id = 'demo-touch'
      dot.style.cssText = 'position:fixed;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;border:1.5px solid rgba(255,248,236,0.86);background:rgba(24,23,27,0.18);pointer-events:none;opacity:0;transform:scale(0.8);transition:none;box-shadow:0 0 0 1px rgba(10,10,14,0.55),0 0 12px rgba(255,248,236,0.22);'
      document.body.appendChild(dot)
      api.setDot = (/** @type {number} */ x, /** @type {number} */ y, /** @type {boolean} */ on) => {
        dot.style.left = `${x}px`
        dot.style.top = `${y}px`
        dot.style.opacity = on ? '1' : '0'
        dot.style.transform = on ? 'scale(1)' : 'scale(0.75)'
      }
    })

    const totalSec = 12.0
    const totalFrames = Math.round(totalSec * fps)
    const dt = 1 / fps
    /** @type {Map<number, string>} */
    const keyFrames = new Map([
      [Math.round(0.8 * fps), 'steady'],
      [Math.round(2.0 * fps), 'braked'],
      [Math.round(7.1 * fps), 'backspin-blur'],
      [Math.round(10.8 * fps), 'orbit']
    ])

    let activeId = 1
    let down = false
    let orbitDown = false

    /** Helper to convert polar disc (angle clockwise from top, radius) to client px and drive pointer. */
    async function discAction(/** @type {'down' | 'move' | 'up'} */ kind, /** @type {number} */ angle, /** @type {number} */ radius, /** @type {number} */ timeMs) {
      await page.evaluate((kind, angle, radius, timeMs, id) => {
        const api = /** @type {any} */ (window).djFeel
        const nx = Math.sin(angle) * radius
        const ny = Math.cos(angle) * radius
        const pt = api.discToClient(nx, ny)
        api.setTouchVisual(nx, ny)
        if (kind === 'down') {
          api.pointer.down({ id, x: pt.x, y: pt.y, time: timeMs })
          api.setDot(pt.x, pt.y, true)
        } else if (kind === 'move') {
          api.pointer.move({ id, x: pt.x, y: pt.y, time: timeMs })
          api.setDot(pt.x, pt.y, true)
        } else {
          api.pointer.up({ id, x: pt.x, y: pt.y, time: timeMs })
          api.setDot(pt.x, pt.y, false)
        }
      }, kind, angle, radius, timeMs, activeId)
    }

    async function clientAction(/** @type {'down' | 'move' | 'up'} */ kind, /** @type {number} */ x, /** @type {number} */ y, /** @type {number} */ timeMs) {
      await page.evaluate((kind, x, y, timeMs, id) => {
        const api = /** @type {any} */ (window).djFeel
        if (kind === 'down') {
          api.pointer.down({ id, x, y, time: timeMs })
          api.setDot(x, y, true)
        } else if (kind === 'move') {
          api.pointer.move({ id, x, y, time: timeMs })
          api.setDot(x, y, true)
        } else {
          api.pointer.up({ id, x, y, time: timeMs })
          api.setDot(x, y, false)
        }
      }, kind, x, y, timeMs, activeId)
    }

    for (let f = 0; f < totalFrames; f++) {
      const t = f * dt
      const ms = t * 1000

      // 1. 1.5s..2.2s: Grab at 3 o'clock & hold still -> crisp exponential brake + case dip.
      if (t >= 1.5 && t < 4.2) {
        if (!down) {
          activeId++
          down = true
          await discAction('down', Math.PI * 0.42, 0.78, ms)
        } else if (t >= 2.2) {
          // 2. 2.2s..4.2s: Rhythmic baby scratch (3 reversals, 1:1 angle lock).
          const u = t - 2.2
          const scratchAngle = Math.PI * 0.42 - 0.85 * Math.sin(u * Math.PI * 2.0)
          await discAction('move', scratchAngle, 0.78, ms)
        }
      } else if (down && t >= 4.2 && t < 5.1) {
        // 3. Release cleanly from pause -> smooth spin-up back to 1x.
        await discAction('up', Math.PI * 0.42, 0.78, ms)
        down = false
      } else if (t >= 5.1 && t < 5.38) {
        // 4. Small backspin (~-3.2x).
        const u = t - 5.1
        const a = Math.PI * 0.35 - u * 11.2
        if (!down) {
          activeId++
          down = true
          await discAction('down', a, 0.84, ms)
        } else {
          await discAction('move', a, 0.84, ms)
        }
      } else if (down && t >= 5.38 && t < 6.6) {
        await discAction('up', Math.PI * 0.35 - 0.28 * 11.2, 0.84, ms)
        down = false
      } else if (t >= 6.6 && t < 6.92) {
        // 5. Strong backspin (~-6.5x) -> subtle rotational blur + real-speed sheen.
        const u = t - 6.6
        const a = Math.PI * 0.55 - u * 23.0
        if (!down) {
          activeId++
          down = true
          await discAction('down', a, 0.86, ms)
        } else {
          await discAction('move', a, 0.86, ms)
        }
      } else if (down && t >= 6.92 && t < 8.5) {
        await discAction('up', Math.PI * 0.55 - 0.32 * 23.0, 0.86, ms)
        down = false
      } else if (t >= 8.5 && t < 8.76) {
        // 6. Forward throw (~+4.5x).
        const u = t - 8.5
        const a = -Math.PI * 0.3 + u * 16.0
        if (!down) {
          activeId++
          down = true
          await discAction('down', a, 0.82, ms)
        } else {
          await discAction('move', a, 0.82, ms)
        }
      } else if (down && t >= 8.76 && t < 9.7) {
        await discAction('up', -Math.PI * 0.3 + 0.26 * 16.0, 0.82, ms)
        down = false
      } else if (t >= 9.7 && t < 11.6) {
        // 7. Off-disc drag orbits the jewel case smoothly while disc keeps spinning.
        const u = (t - 9.7) / 1.9
        const ox = width * 0.14 + Math.sin(u * Math.PI * 2) * 85
        const oy = height * 0.26 + Math.sin(u * Math.PI) * 55
        if (!orbitDown) {
          activeId++
          orbitDown = true
          await clientAction('down', ox, oy, ms)
        } else {
          await clientAction('move', ox, oy, ms)
        }
      } else if (orbitDown && t >= 11.6) {
        await clientAction('up', width * 0.14, height * 0.26, ms)
        orbitDown = false
      }

      await page.evaluate((dtSec, nowMs) => /** @type {any} */ (window).djFeel.step(dtSec, nowMs), dt, ms)
      const buf = /** @type {Uint8Array} */ (await page.screenshot({ type: 'png' }))
      if (shotsDir && keyFrames.has(f)) {
        const { writeFile, mkdir } = await import('node:fs/promises')
        await mkdir(shotsDir, { recursive: true })
        await writeFile(join(shotsDir, `${keyFrames.get(f)}.png`), buf)
      }
      if (!ff.stdin.write(buf)) {
        await new Promise((resolve) => ff.stdin.once('drain', resolve))
      }
    }
    if (pageErr) throw pageErr
    ff.stdin.end()
    const code = await new Promise((resolve) => ff.on('close', resolve))
    if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${ffErr}`)
    console.log(`Recorded ${resolve(ROOT, out)} (${totalFrames} frames @ ${fps} fps)`)
  } finally {
    await browser.close().catch(() => {})
    server.close()
  }
}

const { values: opt } = parseArgs({
  options: {
    record: { type: 'boolean', default: false },
    out: { type: 'string', default: 'tools/dj-feel-demo.mp4' },
    fps: { type: 'string', default: '60' },
    size: { type: 'string', default: '960x600' },
    gpu: { type: 'boolean', default: false },
    shots: { type: 'string', default: '' },
    port: { type: 'string', default: '0' },
    open: { type: 'boolean', default: false }
  }
})

if (opt.record) {
  const [width, height] = opt.size.split('x').map(Number)
  await record({ out: opt.out, fps: Number(opt.fps), width, height, gpu: opt.gpu, shotsDir: opt.shots || null })
} else {
  const { url } = await startServer(Number(opt.port))
  console.log(`DJ disc feel prototype: ${url}`)
  if (opt.open && process.platform === 'win32') {
    execFile('cmd', ['/c', 'start', '', url])
  }
}
