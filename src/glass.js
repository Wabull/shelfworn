// The glass the controls are made of. It is drawn on the finished picture, only where there is a
// control, and what makes it glass is what it does to light: along the edge it bends what is behind
// and catches the lights of the room the cases stand in. Its middle is clear. Only right behind what
// is read is the picture blurred and darkened. The thin line of the edge and the letters are the
// page's, at the screen's own pixels.
import { ROOM } from './shaders.js'

const PIECES = '#views, #close-up button, #fresh, #more, #note, dialog'
const SMALL = 4 // the blurred copy has a pixel for each of these, each way
const AROUND = 6 // pixels around a piece that its blur and its bend can reach, in the small copy
const SETTLES = 400 // milliseconds a piece can take to come, go or change
const REACH = 46 // how far around the letters it is darker, in the page's pixels
const MOST = 64 // boxes of letters drawn at once

/**
 * `deep`: how wide the edge is, in the page's pixels; `bend`: how far it takes what is behind, in edges;
 * `split`: how far apart it takes the colours; `shine`: how much of the room it gives back.
 * @type {Record<string, { deep: number, bend: number, split: number, shine: number }>}
 */
const LOOKS = {
  a: { deep: 10, bend: 0.9, split: 0.04, shine: 1.6 },
  b: { deep: 16, bend: 1.5, split: 0.08, shine: 2.8 },
  c: { deep: 24, bend: 2.1, split: 0.12, shine: 4 }
}

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1), 0, 1); }`
/** @param {boolean} clear without what is behind: nothing is bent nor blurred */
const FRAGMENT = (clear) => `#version 300 es
precision highp float;
#define varying in
${clear ? '#define CLEAR' : ''}
${ROOM.fragmentShader.split('void main')[0].replace('varying vec3 vWay;', '')}
uniform sampler2D uNear, uFar, uLetters;
uniform vec2 uSize;    // of the picture, in pixels
uniform vec4 uBox;     // middle and half size
uniform vec3 uShape;   // radius, how wide the edge is, how much there is of the piece
uniform vec3 uLook;    // bend, split, shine
uniform vec2 uLean;
out vec4 colour;
void main() {
  vec2 p = gl_FragCoord.xy - uBox.xy;
  vec2 q = abs(p) - uBox.zw + uShape.x;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uShape.x;
  if (d > 0.5) discard;
  vec2 way = sign(p) * (q.x > 0.0 && q.y > 0.0 ? normalize(q) : q.x > q.y ? vec2(1, 0) : vec2(0, 1));
  float t = clamp(1.0 + d / uShape.y, 0.0, 1.0);
  float letters = texture(uLetters, gl_FragCoord.xy / uSize).r;
  vec3 c = vec3(0);
  float there = 0.0;
#ifndef CLEAR
  if (t > 0.0) {
    // The edge is round, as a drop's: the nearer its end, the further inside it looks.
    vec2 off = way * uShape.y * uLook.x * (1.0 - sqrt(1.0 - 0.98 * t * t));
    vec3 from = vec3(1.0 - uLook.y, 1.0, 1.0 + uLook.y);
    c = vec3(texture(uNear, (gl_FragCoord.xy - off * from.r) / uSize).r, texture(uNear, (gl_FragCoord.xy - off * from.g) / uSize).g, texture(uNear, (gl_FragCoord.xy - off * from.b) / uSize).b);
    there = smoothstep(0.0, 0.3, t);
    c *= there;
  }
#endif
  if (letters > 0.0) {
#ifdef CLEAR
    vec3 soft = vec3(0);
    letters *= 0.65;
#else
    vec2 texel = ${SMALL}.0 / uSize;
    vec3 soft = texture(uFar, gl_FragCoord.xy / uSize).rgb * 0.28;
    for (int i = 0; i < 4; i++) soft += 0.18 * texture(uFar, gl_FragCoord.xy / uSize + texel * 1.3 * vec2(i < 2 ? -1 : 1, (i & 1) * 2 - 1)).rgb;
    // Dark things stay as they are and light ones come down: pale letters are read over any cover.
    soft *= 0.8 / (1.0 + 1.25 * dot(soft, vec3(0.2126, 0.7152, 0.0722)));
#endif
    c = mix(c, soft, letters);
    there = 1.0 - (1.0 - there) * (1.0 - letters);
  }
  if (t > 0.0) {
    vec3 eye = normalize(vec3((gl_FragCoord.xy / uSize - 0.5) * vec2(0.5, 0.3), -1.0));
    vec3 lit;
    for (int i = 0; i < 3; i++) {
      float s = min(0.985, t * t * t * (1.0 + 0.5 * uLook.y * float(i - 1)));
      // It is a little domed, so no light goes all along an edge.
      vec3 n = normalize(vec3(way * s + (p / uBox.zw * 0.3 + uLean) * t, sqrt(1.0 - s * s)));
      float graze = 1.0 - max(0.0, -dot(eye, n));
      // What its face gives back, and fainter, what went in and comes out by the other side.
      float part = 0.04 + 0.96 * graze * graze * graze * graze * graze;
#ifdef CLEAR
      lit = vec3(part * room(reflect(eye, n), 0.03));
      break;
#else
      lit[i] = part * (room(reflect(eye, n), 0.03) + 0.3 * room(reflect(eye, vec3(-n.xy, n.z)), 0.05));
#endif
    }
    c += min(lit * uLook.z, vec3(0.85)) * smoothstep(0.0, 0.15, t);
  }
  colour = vec4(c, there) * clamp(0.5 - d, 0.0, 1.0) * uShape.z;
}`
// Where there are letters, a soft box around each, in a small picture of its own.
const BOXES = `#version 300 es
uniform vec4 uBoxes[${MOST}]; // middle and half size, in pixels
uniform vec2 uSize;
uniform float uReach;
out vec2 vAt;
flat out vec2 vHalf;
void main() {
  vec4 box = uBoxes[gl_InstanceID];
  vHalf = box.zw;
  vAt = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vAt *= vHalf + uReach;
  gl_Position = vec4((box.xy + vAt) / uSize * 2.0 - 1.0, 0, 1);
}`
const SOFT = `#version 300 es
precision highp float;
in vec2 vAt;
flat in vec2 vHalf;
uniform float uReach;
out vec4 colour;
void main() {
  // Round at its ends, whole behind the letters and gone without an edge.
  float round_ = 0.5 * min(vHalf.x, vHalf.y);
  float d = max(0.0, length(max(abs(vAt) - vHalf + round_, 0.0)) - round_ * 1.42) / uReach;
  colour = vec4(max(0.0, exp(-5.0 * d * d) - 0.0067));
}`

/**
 * @param {import('three').WebGLRenderer} renderer whose picture it is drawn on, once it is finished
 * @param {() => void} wake asks for pictures, for as long as `changing` says
 * @param {{ clear?: boolean, look?: string }} [how] `clear`: the same shape without looking through it, for a modest card
 */
export function createGlass(renderer, wake, { clear = false, look = 'c' } = {}) {
  const gl = /** @type {WebGL2RenderingContext} */ (renderer.getContext())
  const { deep, bend, split, shine } = LOOKS[look] ?? LOOKS.c
  /** @typedef {{ frame: WebGLFramebuffer, texture: WebGLTexture, width: number, height: number }} Copy */
  /** @typedef {{ program: WebGLProgram, at: Record<string, WebGLUniformLocation | null> }} Program */
  /** @type {{ glass: Program, boxes: Program, none: WebGLVertexArrayObject, width: number, height: number, half: Copy | null, small: Copy | null, letters: Copy } | null} */
  let made = null
  let until = 0
  /** Where its pieces and their letters are; null when something may have moved. @type {ReturnType<typeof measure> | null} */
  let placed = null
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  /** The hand turns the light on it a little. */
  const lean = { x: 0, y: 0, toX: 0, toY: 0, at: 0 }

  /** @param {number} side how many pixels of the picture one of its has, each way @param {number} [kind] @returns {Copy} */
  function copy(side, kind = gl.RGBA8) {
    const [width, height] = [Math.ceil(gl.drawingBufferWidth / side), Math.ceil(gl.drawingBufferHeight / side)]
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texStorage2D(gl.TEXTURE_2D, 1, kind, width, height)
    for (const what of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, what, gl.LINEAR)
    for (const what of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, what, gl.CLAMP_TO_EDGE)
    const frame = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return { frame, texture, width, height }
  }
  /** @param {string} vertex @param {string} fragment @param {string[]} names @returns {Program} */
  function compile(vertex, fragment, names) {
    const program = gl.createProgram()
    for (const [kind, text] of /** @type {const} */ ([[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]])) {
      const shader = /** @type {WebGLShader} */ (gl.createShader(kind))
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'glass')
    return { program, at: Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)])) }
  }
  const copies = () => ({ width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, half: clear ? null : copy(2), small: clear ? null : copy(SMALL), letters: copy(SMALL, gl.R8) })
  const make = () => ({ glass: compile(VERTEX, FRAGMENT(clear), ['uNear', 'uFar', 'uLetters', 'uSize', 'uBox', 'uShape', 'uLook', 'uLean']), boxes: compile(BOXES, SOFT, ['uBoxes', 'uSize', 'uReach']), none: gl.createVertexArray(), ...copies() })
  // The card was taken away: with it, all that was made.
  renderer.domElement.addEventListener('webglcontextlost', () => (made = null))

  const hidden = () => document.body.classList.contains('quiet') && performance.now() > until && !document.querySelector('dialog[open], #note.on')
  /** Something of it comes, goes or changes: the picture has to follow for a moment. */
  function stir() {
    until = performance.now() + SETTLES
    placed = null
    wake()
  }
  /** Other letters, in their place. */
  function rewrite() {
    placed = null
    if (!hidden()) wake()
  }
  const [sizes, states, words] = [new ResizeObserver(stir), new MutationObserver(stir), new MutationObserver(rewrite)]
  for (const e of [document.body, ...document.querySelectorAll(`${PIECES}, #close-up`)]) {
    states.observe(e, { attributes: true, attributeFilter: ['class', 'open', 'hidden'] })
    if (e === document.body) continue
    sizes.observe(e)
    words.observe(e, { childList: true, characterData: true, subtree: true })
  }
  addEventListener('scroll', rewrite, { capture: true, passive: true })
  addEventListener('resize', stir)
  void document.fonts.ready.then(rewrite)
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || still.matches || hidden()) return
    Object.assign(lean, { toX: (e.clientX / innerWidth - 0.5) * 0.16, toY: (0.5 - e.clientY / innerHeight) * 0.12 })
    wake()
  }, { passive: true })
  document.body.classList.add('glass')

  /** The boxes of what is read in a piece, in the page's pixels. @param {Element} piece @param {DOMRect} inside */
  function lettersOf(piece, inside) {
    /** One for each thing that is pressed: what it says and its drawing go together. @type {Map<Node, DOMRect[]>} */
    const found = new Map()
    const keep = (/** @type {Node} */ node, /** @type {DOMRect[]} */ rects) => {
      const own = (node.parentElement?.closest('.line') ?? node.parentElement?.closest('button')) || node
      const all = [...(found.get(own) ?? []), ...rects].filter((r) => r.width && r.height)
      if (own === node || !all.length) return void found.set(own, all)
      const [x, y] = [Math.min(...all.map((r) => r.left)), Math.min(...all.map((r) => r.top))]
      found.set(own, [new DOMRect(x, y, Math.max(...all.map((r) => r.right)) - x, Math.max(...all.map((r) => r.bottom)) - y)])
    }
    const walker = document.createTreeWalker(piece, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Text) {
        if (!node.data.trim() || node.parentElement?.closest('.main')) continue // dark letters on their own light
        range.selectNodeContents(node)
        keep(node, [...range.getClientRects()])
      } else if (/^(svg|input|progress)$/.test(/** @type {Element} */ (node).localName)) {
        const { x, y, width, height } = /** @type {Element} */ (node).getBoundingClientRect()
        const thin = /** @type {HTMLInputElement} */ (node).type === 'range' ? 0.35 : 0 // its line, not all that can be touched
        keep(node, [new DOMRect(x, y + height * thin, width, height * (1 - 2 * thin))])
      }
    }
    return [...found.values()].flat().filter((r) => r.width && r.height && r.bottom > inside.top && r.top < inside.bottom)
  }
  /** The pieces that are seen now and their letters, in the picture's pixels. */
  function measure() {
    const k = gl.drawingBufferWidth / innerWidth
    const box = (/** @type {DOMRect} */ r) => [r.left * k + (r.width * k) / 2, gl.drawingBufferHeight - (r.top * k + (r.height * k) / 2), (r.width * k) / 2, (r.height * k) / 2]
    /** @type {number[]} */
    const letters = []
    const pieces = [...document.querySelectorAll(PIECES)].flatMap((e) => {
      const { opacity, borderTopLeftRadius } = getComputedStyle(e)
      const of = e.parentElement?.id === 'close-up' ? Number(getComputedStyle(e.parentElement).opacity) : 1
      const there = Number(opacity) * of
      const r = there > 0.004 && !e.classList.contains('word') ? e.getBoundingClientRect() : null
      if (!r?.width) return []
      const [x, y, w, h] = box(r)
      for (const one of lettersOf(e, r)) letters.push(...box(one))
      return { x, y, w, h, round: Math.min(parseFloat(borderTopLeftRadius) * k, w, h), there, deep: Math.min(w, h, deep * k) }
    })
    return { pieces, letters: new Float32Array(letters), k }
  }

  /** @param {NonNullable<typeof made>} made @param {NonNullable<typeof placed>} where */
  function drawLetters({ boxes, letters }, where) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, letters.frame)
    gl.viewport(0, 0, letters.width, letters.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(boxes.program)
    gl.uniform2f(boxes.at.uSize, letters.width * SMALL, letters.height * SMALL)
    gl.uniform1f(boxes.at.uReach, REACH * where.k)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR) // two that touch make one
    for (let i = 0; i < where.letters.length; i += 4 * MOST) {
      const some = where.letters.subarray(i, i + 4 * MOST)
      gl.uniform4fv(boxes.at.uBoxes, some)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, some.length / 4)
    }
  }

  /** Over the finished picture. With nothing to show it does nothing. @param {number} [travel] how far the collection still has to go, in discs @returns {number} how many pieces */
  function draw(travel = 0) {
    if (gl.isContextLost() || hidden()) return 0
    const now = performance.now()
    const near = 1 - Math.exp(-Math.min(0.05, (now - lean.at) / 1000) * 9)
    Object.assign(lean, { x: lean.x + (lean.toX - lean.x) * near, y: lean.y + (lean.toY - lean.y) * near, at: now })
    const [width, height] = [gl.drawingBufferWidth, gl.drawingBufferHeight]
    const moved = now < until || !placed || made?.width !== width || made.height !== height
    if (moved) placed = measure()
    const { pieces } = /** @type {NonNullable<typeof placed>} */ (placed)
    if (!pieces.length) return 0
    made ??= make()
    if (made.width !== width || made.height !== height) {
      for (const one of [made.half, made.small, made.letters]) {
        if (!one) continue
        gl.deleteFramebuffer(one.frame)
        gl.deleteTexture(one.texture)
      }
      Object.assign(made, copies())
    }
    const { glass: { program, at }, none, half, small, letters } = made
    for (const what of [gl.SCISSOR_TEST, gl.DEPTH_TEST, gl.CULL_FACE, gl.STENCIL_TEST]) gl.disable(what)
    if (half && small) {
      // Twice to the half, so each pixel is the mean of all it stands for, and only around the pieces.
      const parts = pieces.map(({ x, y, w, h }) => {
        const low = (/** @type {number} */ v) => Math.max(0, Math.floor(v / SMALL) - AROUND)
        return [low(x - w), low(y - h), Math.min(small.width, Math.ceil((x + w) / SMALL) + AROUND), Math.min(small.height, Math.ceil((y + h) / SMALL) + AROUND)]
      })
      for (const [from, to, n] of /** @type {const} */ ([[null, half, 2], [half.frame, small, 1]])) {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from)
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.frame)
        for (const [x0, y0, x1, y1] of parts) gl.blitFramebuffer(x0 * n * 2, y0 * n * 2, x1 * n * 2, y1 * n * 2, x0 * n, y0 * n, x1 * n, y1 * n, gl.COLOR_BUFFER_BIT, gl.LINEAR)
      }
    }
    gl.bindVertexArray(none)
    gl.enable(gl.BLEND)
    gl.blendEquation(gl.FUNC_ADD)
    gl.colorMask(true, true, true, true)
    if (moved) drawLetters(made, /** @type {NonNullable<typeof placed>} */ (placed))
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    gl.useProgram(program)
    for (const [i, one] of [half, small, letters].entries()) {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, one?.texture ?? null)
      gl.bindSampler(i, null)
    }
    gl.uniform1i(at.uNear, 0)
    gl.uniform1i(at.uFar, 1)
    gl.uniform1i(at.uLetters, 2)
    gl.uniform2f(at.uSize, width, height)
    gl.uniform3f(at.uLook, bend, split, shine)
    const swing = still.matches ? 0 : Math.max(-1, Math.min(1, travel / 4)) * 0.12
    gl.uniform2f(at.uLean, lean.x + swing, lean.y)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
    gl.enable(gl.SCISSOR_TEST)
    for (const { x, y, w, h, round, there, deep } of pieces) {
      gl.scissor(Math.floor(x - w), Math.floor(y - h), Math.ceil(2 * w) + 1, Math.ceil(2 * h) + 1)
      gl.uniform4f(at.uBox, x, y, w, h)
      gl.uniform3f(at.uShape, round, deep, there)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.disable(gl.SCISSOR_TEST)
    renderer.resetState()
    return pieces.length
  }
  const turning = () => Math.abs(lean.toX - lean.x) + Math.abs(lean.toY - lean.y) > 0.002
  return { draw, changing: () => performance.now() < until || (turning() && !hidden()) }
}
