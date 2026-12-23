// The pointer goes through Chrome and the ordinary canvas handlers. Copy the rendered
// frame before WebGL discards it and mux it with the direct player's own audio output.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

/** @param {import('puppeteer-core').Page} page @param {string} folder */
export async function record(page, folder) {
  const latency = await page.evaluate(async () => {
    const results = []
    for (const latencyHint of /** @type {const} */ (['playback', 'interactive'])) {
      const context = new AudioContext({ latencyHint, sampleRate: 48000 })
      await context.resume()
      await new Promise((resolve) => setTimeout(resolve, 250))
      results.push({ latencyHint, baseMs: 1000 * context.baseLatency, outputMs: 1000 * context.outputLatency })
      await context.close()
    }
    return results
  })
  console.table(latency)
  const { cx, cy, radius, yaw } = await page.evaluate(async () => {
    const { cds } = /** @type {any} */ (window)
    const { context, loud } = cds.player.output()
    const audio = context.createMediaStreamDestination()
    loud.connect(audio)
    const stage = /** @type {HTMLCanvasElement} */ (document.querySelector('#stage'))
    const picture = document.createElement('canvas')
    picture.width = innerWidth
    picture.height = innerHeight
    const pen = /** @type {CanvasRenderingContext2D} */ (picture.getContext('2d'))
    const cursor = { x: -100, y: -100, down: false }
    for (const name of /** @type {const} */ (['pointermove', 'pointerdown', 'pointerup'])) {
      window.addEventListener(name, (e) => Object.assign(cursor, { x: e.clientX, y: e.clientY, down: !!e.buttons }), true)
    }
    const draw = cds.stage.draw
    cds.stage.draw = (/** @type {unknown[]} */ ...args) => {
      draw(...args)
      pen.drawImage(stage, 0, 0, innerWidth, innerHeight)
      pen.fillStyle = cursor.down ? '#ff694e' : '#fff6e0'
      pen.strokeStyle = '#122136'
      pen.lineWidth = 3
      pen.beginPath()
      pen.arc(cursor.x, cursor.y, cursor.down ? 12 : 8, 0, 2 * Math.PI)
      pen.fill()
      pen.stroke()
      if (cursor.down) {
        pen.strokeStyle = '#fff6e0'
        pen.lineWidth = 2
        pen.beginPath()
        pen.arc(cursor.x, cursor.y, 18, 0, 2 * Math.PI)
        pen.stroke()
      }
    }
    const stream = picture.captureStream(30)
    stream.addTrack(audio.stream.getAudioTracks()[0])
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8,opus', videoBitsPerSecond: 4000000 })
    const frames = /** @type {Blob[]} */ ([])
    recorder.ondataavailable = (e) => frames.push(e.data)
    Object.assign(window, { finish: () => new Promise((resolve) => {
      recorder.onstop = () => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.readAsDataURL(new Blob(frames))
      }
      recorder.stop()
    }) })
    const disc = cds.stage.discAt(cds.placed()[0])
    const cx = (1 + disc.x) * innerWidth / 2
    const cy = (1 - disc.y) * innerHeight / 2
    let radius = 0
    while (radius < innerWidth && cds.stage.onDisc(cds.placed()[0], cx + radius, cy)) radius++
    // Let the canvas copy and the first shader draws warm up before starting the clock.
    await new Promise((resolve) => setTimeout(resolve, 1200))
    recorder.start()
    return { cx, cy, radius, yaw: cds.state.chosen.yaw }
  })
  assert.ok(radius > 60)
  const place = () => page.evaluate(() => /** @type {any} */ (window).cds.player.position())
  const move = (/** @type {number} */ a) => page.mouse.move(cx + radius * 0.72 * Math.sin(a), cy - radius * 0.72 * Math.cos(a))
  let angle = 0
  async function stroke(/** @type {number} */ radians, /** @type {number} */ ms) {
    const began = performance.now()
    let t = 0
    do {
      await wait(7)
      t = Math.min(1, (performance.now() - began) / ms)
      await move(angle + t * radians)
    } while (t < 1)
    angle += radians
  }
  // Let Chrome's realtime encoder settle before the take, then trim this lead-in.
  const lead = 4.5
  await wait(lead * 1000 + 1500)
  await move(0)
  await wait(250)
  await page.mouse.down()
  await wait(450)
  const held = await place()
  console.log({ cx, cy, radius, held })
  assert.equal(held.rate, 0)
  const spin = () => page.evaluate(() => {
    const { cds } = /** @type {any} */ (window)
    return cds.discOf(cds.now.albumId).spin
  })
  const initialSpin = await spin()
  await stroke(Math.PI * 2, 1300)
  await wait(220)
  const forward = await place()
  console.log({ forward })
  assert.ok(Math.abs(forward.at - held.at - 1.8) < 0.025)
  assert.ok(Math.cos(await spin() - initialSpin) > 0.995)
  await stroke(-Math.PI * 2, 900)
  await wait(240)
  const back = await place()
  console.log({ back })
  assert.ok(Math.abs(back.at - held.at) < 0.025)
  for (let i = 0; i < 3; i++) {
    await stroke(2.1, 280)
    await stroke(-2.1, 240)
  }
  await wait(300)
  await stroke(1.9, 600)
  await wait(350)
  await page.mouse.up()
  await wait(1100)
  const released = await place()
  console.log({ released })
  assert.equal(released.rate, 1)
  assert.ok(released.at > back.at + 1.4)
  await page.mouse.down()
  await stroke(-2.8, 290)
  await page.mouse.up()
  await wait(60)
  const flick = await place()
  console.log({ flick })
  assert.ok(flick.rate < 0)
  await wait(1550)
  assert.equal((await place()).rate, 1)
  const caseYaw = () => page.evaluate(() => /** @type {any} */ (window).cds.state.chosen.yaw)
  assert.ok(Math.abs(await caseYaw() - yaw) < 0.001)
  await page.mouse.move(cx - radius * 1.45, cy, { steps: 16 })
  await page.mouse.down()
  await page.mouse.move(cx - radius * 1.1, cy + 20, { steps: 26 })
  await wait(180)
  await page.mouse.up()
  assert.ok(Math.abs(await caseYaw() - yaw) > 0.05)
  await wait(700)
  const data = await page.evaluate(() => /** @type {any} */ (window).finish())
  const webm = join(folder, 'scratch.webm')
  await writeFile(webm, Buffer.from(data, 'base64'))
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', webm, '-ss', String(lead), '-c:v', 'libx264', '-threads', '2', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', 'docs/scratch.mp4'], { windowsHide: true })
}
