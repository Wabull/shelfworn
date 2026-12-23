// Standalone interactive prototype for Shelfworn DJ disc feel & look.
// Renders an open translucent jewel case with a made-up spinning CD in WebGL2:
// - Drag on the disc to brake, scratch, flick or backspin (mouse & touch)
// - Drag anywhere else to orbit the jewel case
// - Two fingers pinch-to-zoom & pan (cancels an active scratch cleanly without flick)
// Zero HUD, zero waveforms, zero DJ buttons: the disc is the protagonist.

import {
  HUB_RADIUS,
  createDiscPointer,
  createTurntable,
  springStep
} from '../src/dj-feel.js'

// Shelfworn jewel case coordinates (centimetres, matching src/stage.js).
const DISC_CX = 0.73
const DISC_CY = 0
const DISC_Z = 0.16
const DISC_R = 5.65

/** Builds a made-up high-contrast CD print texture so rotation, slip and blur read clearly without any HUD. */
function paintMadeUpDisc() {
  const size = 1024
  const c = document.createElement('canvas')
  c.width = size
  c.height = size
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'))
  const half = size / 2

  // Warm charcoal lacquer base.
  g.fillStyle = '#18171b'
  g.fillRect(0, 0, size, size)

  // Subtle off-centre vinyl-style tone rings.
  for (let r = size * 0.18; r < size * 0.49; r += 6) {
    g.beginPath()
    g.arc(half, half, r, 0, Math.PI * 2)
    g.strokeStyle = r % 18 === 0 ? 'rgba(255,250,242,0.045)' : 'rgba(255,250,242,0.018)'
    g.lineWidth = 1.2
    g.stroke()
  }

  // Asymmetric warm bone half-moon & vermilion wedge (high contrast, unmistakably made-up).
  g.save()
  g.translate(half, half)

  g.beginPath()
  g.moveTo(0, 0)
  g.arc(0, 0, size * 0.485, -Math.PI * 0.62, Math.PI * 0.24)
  g.closePath()
  g.fillStyle = '#ebe4d6'
  g.fill()

  // Vermilion terracotta accent sector.
  g.beginPath()
  g.moveTo(0, 0)
  g.arc(0, 0, size * 0.485, -Math.PI * 0.62, -Math.PI * 0.34)
  g.closePath()
  g.fillStyle = '#c84b31'
  g.fill()

  // Deep slate band & crisp cue hairline (acts like a vinyl cue sticker without breaking aesthetic).
  g.beginPath()
  g.arc(0, 0, size * 0.39, Math.PI * 0.35, Math.PI * 1.15)
  g.lineWidth = size * 0.045
  g.strokeStyle = '#2d313d'
  g.stroke()

  // Fine radial alignment hairline at 12 o'clock + bold dot.
  g.strokeStyle = '#18171b'
  g.lineWidth = 4
  g.beginPath()
  g.moveTo(0, -size * 0.19)
  g.lineTo(0, -size * 0.47)
  g.stroke()

  g.fillStyle = '#f5efe2'
  g.beginPath()
  g.arc(0, -size * 0.415, size * 0.022, 0, Math.PI * 2)
  g.fill()

  // Made-up record typography on the cream face (cleanly outside the 0.345 mirror ring).
  g.fillStyle = '#18171b'
  g.textAlign = 'left'
  g.font = '700 40px "Segoe UI", system-ui, sans-serif'
  g.fillText('LOW TIDE', size * 0.195, -size * 0.045)
  g.font = '500 22px "Segoe UI", system-ui, sans-serif'
  g.fillStyle = 'rgba(24,23,27,0.68)'
  g.fillText('THE GLASS HARBOUR', size * 0.195, size * 0.008)
  g.font = '600 16px "Consolas", monospace'
  g.fillText('33⅓ RPM · 1.8S · 01', size * 0.195, size * 0.056)

  // Subtle counter-balance mark on the dark side.
  g.fillStyle = 'rgba(235,228,214,0.82)'
  g.textAlign = 'right'
  g.font = '600 22px "Consolas", monospace'
  g.fillText('SIDE A', -size * 0.20, size * 0.075)
  g.fillStyle = 'rgba(235,228,214,0.48)'
  g.font = '500 16px "Consolas", monospace'
  g.fillText('MADE-UP PRESSING', -size * 0.20, size * 0.118)

  // Rim lettering matching Shelfworn's art.js style.
  const rim = 'THE GLASS HARBOUR · LOW TIDE · 33⅓ RPM · MADE-UP DISC 01 · COMPACT DISC DIGITAL AUDIO · '
  const rimR = size * 0.466
  g.font = '600 13px "Segoe UI", system-ui, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const chars = [...rim, ...rim]
  const step = (Math.PI * 2) / chars.length
  chars.forEach((ch, i) => {
    const a = -Math.PI / 2 + i * step
    g.save()
    g.rotate(a + Math.PI / 2)
    g.translate(0, -rimR)
    // Adapt ink polarity to dark vs light hemisphere.
    const deg = ((a * 180) / Math.PI + 360) % 360
    const onLight = deg > 248 || deg < 44
    g.fillStyle = onLight ? 'rgba(20,19,22,0.52)' : 'rgba(240,235,225,0.48)'
    g.fillText(ch, 0, 0)
    g.restore()
  })

  // Metallic clamping ring & polycarbonate clear centre ring (r = 0.16..0.345).
  g.beginPath()
  g.arc(0, 0, size * 0.172, 0, Math.PI * 2)
  g.fillStyle = '#0e0e12'
  g.fill()

  g.restore()
  return c
}

// --- Minimal 4x4 matrix math (column-major, right-handed WebGL) ----------------------------------

/** @returns {Float32Array} */
function mat4Identity() {
  const m = new Float32Array(16)
  m[0] = m[5] = m[10] = m[15] = 1
  return m
}

/** @param {Float32Array} a @param {Float32Array} b */
function mat4Mul(a, b) {
  const out = new Float32Array(16)
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r] * b[c * 4 + 0] +
        a[1 * 4 + r] * b[c * 4 + 1] +
        a[2 * 4 + r] * b[c * 4 + 2] +
        a[3 * 4 + r] * b[c * 4 + 3]
    }
  }
  return out
}

/** @param {number} fovY @param {number} aspect @param {number} near @param {number} far */
function mat4Perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2)
  const nf = 1 / (near - far)
  const m = new Float32Array(16)
  m[0] = f / aspect
  m[5] = f
  m[10] = (far + near) * nf
  m[11] = -1
  m[14] = 2 * far * near * nf
  return m
}

/** @param {number} x @param {number} y @param {number} z */
function mat4Translate(x, y, z) {
  const m = mat4Identity()
  m[12] = x
  m[13] = y
  m[14] = z
  return m
}

/** @param {number} a */
function mat4RotX(a) {
  const m = mat4Identity()
  const c = Math.cos(a)
  const s = Math.sin(a)
  m[5] = c
  m[6] = s
  m[9] = -s
  m[10] = c
  return m
}

/** @param {number} a */
function mat4RotY(a) {
  const m = mat4Identity()
  const c = Math.cos(a)
  const s = Math.sin(a)
  m[0] = c
  m[2] = -s
  m[8] = s
  m[10] = c
  return m
}

/** Inverts a rigid transform (rotation + translation) cleanly. @param {Float32Array} m */
function mat4InvertRigid(m) {
  const out = mat4Identity()
  // Transpose 3x3 rotation
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[c * 4 + r] = m[r * 4 + c]
  }
  const tx = m[12]
  const ty = m[13]
  const tz = m[14]
  out[12] = -(out[0] * tx + out[4] * ty + out[8] * tz)
  out[13] = -(out[1] * tx + out[5] * ty + out[9] * tz)
  out[14] = -(out[2] * tx + out[6] * ty + out[10] * tz)
  return out
}

/** Transforms a 3D point (w=1) by a 4x4 matrix. @param {Float32Array} m @param {number} x @param {number} y @param {number} z */
function transformPoint(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14]
  ]
}

/** Transforms a 3D direction (w=0) by a 4x4 matrix. @param {Float32Array} m @param {number} x @param {number} y @param {number} z */
function transformDir(m, x, y, z) {
  return [
    m[0] * x + m[4] * y + m[8] * z,
    m[1] * x + m[5] * y + m[9] * z,
    m[2] * x + m[6] * y + m[10] * z
  ]
}

// --- WebGL2 Shaders (Shelfworn studio-panel lighting + real-speed disc sheen & 5-tap blur) -------

const COMMON_GLSL = /* glsl */ `
float band(float x, float from, float to, float soft) {
  return smoothstep(from - soft, from + soft, x) - smoothstep(to - soft, to + soft, x);
}
float roomLight(vec3 d, float wide) {
  float az = atan(d.x, d.z);
  float a = wide * 1.4;
  float l = 0.0;
  l += 3.2 * band(d.y, 0.40, 0.58, 0.03 + wide) * band(az, -1.15, 0.55, 0.12 + a);
  l += 3.4 * band(d.y, -0.86, -0.72, 0.03 + wide) * band(az, -1.7, 1.1, 0.2 + a);
  l += 3.0 * band(az, 1.10, 1.24, 0.03 + a) * band(d.y, -0.5, 0.75, 0.1 + wide);
  l += 2.6 * band(az, -1.60, -1.48, 0.03 + a) * band(d.y, -0.6, 0.6, 0.1 + wide);
  return l;
}
vec3 spectrum(float w) {
  vec3 x = vec3((w - 0.610) / 0.052, (w - 0.545) / 0.045, (w - 0.455) / 0.036);
  vec3 c = max(vec3(0.0), 1.0 - x * x);
  c.r += 0.35 * max(0.0, 1.0 - pow((w - 0.425) / 0.028, 2.0));
  return c;
}
`

const VS = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
uniform mat4 uModel;
uniform mat4 uViewProj;
out vec3 vLocal;
out vec3 vWorld;
out vec3 vNorm;
void main() {
  vLocal = aPos;
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNorm = normalize(mat3(uModel) * aNorm);
  gl_Position = uViewProj * w;
}`

const DISC_FS = `#version 300 es
precision highp float;
in vec3 vLocal;
in vec3 vWorld;
in vec3 vNorm;
uniform sampler2D uPrint;
uniform vec3 uCamPos;
uniform vec2 uDisc;
uniform float uRadius;
uniform float uSpin;
uniform float uBlurAngle;
uniform float uShine;
uniform float uSpeedMag;
uniform vec2 uTouch;
uniform float uGrab;
out vec4 fragColor;
${COMMON_GLSL}

vec3 samplePrint(vec2 p, float spin) {
  float c = cos(spin), s = sin(spin);
  vec2 q = mat2(c, s, -s, c) * p;
  return texture(uPrint, vec2(q.x, -q.y) * 0.5 + 0.5).rgb;
}

void main() {
  vec2 p = (vLocal.xy - uDisc) / uRadius;
  float r = length(p);
  if (r > 1.0 || r < 0.155) discard;

  vec3 n = normalize(vNorm);
  vec3 v = normalize(uCamPos - vWorld);
  float facing = max(dot(n, v), 0.0);

  // Cheap 5-tap azimuthal rotational blur ONLY when moving fast (|rate| > 1.8x).
  vec3 ink;
  if (abs(uBlurAngle) > 0.001) {
    ink =
      samplePrint(p, uSpin - uBlurAngle) * 0.12 +
      samplePrint(p, uSpin - uBlurAngle * 0.5) * 0.22 +
      samplePrint(p, uSpin) * 0.32 +
      samplePrint(p, uSpin + uBlurAngle * 0.5) * 0.22 +
      samplePrint(p, uSpin + uBlurAngle) * 0.12;
  } else {
    ink = samplePrint(p, uSpin);
  }

  // Real-speed lacquer sheen: reflection direction leans subtly with signed angular speed.
  vec2 u = p / max(r, 1e-4);
  vec2 tangent = vec2(u.y, -u.x);
  vec3 sheenDir = normalize(reflect(-v, n) + vec3(tangent * (uShine * 0.095), 0.0) + vec3(0.0, 0.08, 0.0));
  float sheen = roomLight(sheenDir, 0.22 + 0.07 * uSpeedMag) * (0.018 + 0.24 * pow(1.0 - facing, 3.6));

  // Subtle radial catch-light that tracks the disc's real spin speed & direction.
  float glintAngle = atan(p.y, p.x) - uShine * 0.35;
  float radialGlint = pow(abs(cos(glintAngle * 2.0 + 0.45)), 10.0) * (0.04 + 0.07 * uSpeedMag);

  // Inner metallic mirror band (r in [0.295, 0.345]) with subtle CD diffraction grating.
  float mirrorBand = band(r, 0.295, 0.345, 0.005);
  float clearRing = band(r, 0.155, 0.295, 0.004);
  float path = abs(dot(normalize(vec3(0.38, -0.65, 0.72) + v), vec3(u, 0.0))) * 1.65;
  float wedge = exp(-pow(dot(normalize(vec3(0.38, -0.65, 0.72) + v), vec3(tangent, 0.0)) + uShine * 0.12, 2.0) * 14.0);
  vec3 prism = (spectrum(path) + spectrum(path * 0.5) * 0.6) * wedge * (0.34 + 0.22 * uSpeedMag);
  float bars = step(0.45, fract(sin(floor(((atan(p.y, p.x) + uSpin) * 57.2958) / 1.15) * 12.9898) * 43758.5453))
    * band(r, 0.302, 0.332, 0.002);

  vec3 col = ink * (0.86 + 0.14 * facing) + vec3(sheen + radialGlint);
  // Blend subtle metallic mirror & translucent inner polycarbonate clamping ring.
  vec3 silver = vec3(0.20, 0.21, 0.23) * (0.7 + 0.4 * facing) + prism + vec3(bars * 0.18 + sheen * 1.5);
  vec3 clearHub = vec3(0.09, 0.095, 0.105) + vec3(sheen * 1.8) + prism * 0.25;
  col = mix(col, silver, mirrorBand * 0.88);
  col = mix(col, clearHub, clearRing * 0.92);

  // Subtle rim lip & clamping ridge.
  col *= 1.0 - 0.36 * smoothstep(0.985, 1.0, r);
  col += 0.12 * band(r, 0.296, 0.302, 0.002);
  col += 0.08 * band(r, 0.158, 0.165, 0.002);

  // Whisper-subtle sheen damping directly under the pressed fingertip (no painted circle/HUD).
  float fingerDist = length(p - uTouch);
  col *= 1.0 - 0.06 * uGrab * exp(-fingerDist * fingerDist * 28.0);

  // Soft filmic tone curve matching Shelfworn's dark-room look.
  col = col / (1.0 + col * 0.22);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}`

const CASE_FS = `#version 300 es
precision highp float;
in vec3 vLocal;
in vec3 vWorld;
in vec3 vNorm;
uniform vec3 uCamPos;
uniform vec4 uBase;
uniform float uKind; // 0 = dark tray, 1 = clear plastic/lid, 2 = spindle hub
out vec4 fragColor;
${COMMON_GLSL}

void main() {
  vec3 n = normalize(vNorm);
  if (!gl_FrontFacing) n = -n;
  vec3 v = normalize(uCamPos - vWorld);
  float facing = max(dot(n, v), 0.0);
  float fresnel = pow(1.0 - facing, 3.2);
  float spec = roomLight(reflect(-v, n), 0.09);

  vec3 col = uBase.rgb * (0.65 + 0.35 * facing);
  float alpha = uBase.a;

  if (uKind < 0.5) {
    // Translucent charcoal tray with recessed disc well & corner ribs.
    vec2 p = vLocal.xy - vec2(0.73, 0.0);
    float r = length(p);
    float wellEdge = band(r, 5.72, 5.88, 0.05);
    col += vec3(0.045, 0.048, 0.055) * wellEdge;
    // Fine left spine ribs (classic jewel case detail).
    float ribs = step(vLocal.x, -5.65) * (0.5 + 0.5 * sin(vLocal.y * 14.0));
    col += vec3(0.025) * ribs;
    col += vec3(0.86, 0.90, 0.96) * spec * (0.045 + 0.18 * fresnel);
  } else if (uKind < 1.5) {
    // Clear polystyrene lid & walls: bright bevel catch-light, quiet centre.
    float rimX = smoothstep(5.4, 6.2, abs(vLocal.x));
    float rimY = smoothstep(5.5, 6.15, abs(vLocal.y));
    float edgeGlow = max(rimX, rimY);
    col += vec3(0.90, 0.94, 1.0) * spec * (0.06 + 0.34 * fresnel + 0.22 * edgeGlow);
    alpha = clamp(uBase.a + 0.24 * fresnel + 0.25 * edgeGlow, 0.0, 0.85);
  } else {
    // Moulded centre spindle rosette teeth behind the disc hole.
    float a = atan(vLocal.y, vLocal.x - 0.73);
    float teeth = 0.5 + 0.5 * cos(a * 8.0);
    col += vec3(0.04) * teeth + vec3(0.6) * spec * (0.04 + 0.14 * fresnel);
  }

  col = col / (1.0 + col * 0.22);
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));
  fragColor = vec4(col, alpha);
}`

/** Builds an axis-aligned box mesh (positions + normals). @param {number} x0 @param {number} y0 @param {number} z0 @param {number} x1 @param {number} y1 @param {number} z1 */
function makeBox(x0, y0, z0, x1, y1, z1) {
  /** @type {number[]} */
  const pos = []
  /** @type {number[]} */
  const norm = []
  /** @param {number[][]} pts @param {number[]} n */
  const quad = (pts, n) => {
    for (const idx of [0, 1, 2, 0, 2, 3]) {
      pos.push(...pts[idx])
      norm.push(...n)
    }
  }
  quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1])
  quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1])
  quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0])
  quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0])
  quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0])
  quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0])
  return { pos: new Float32Array(pos), norm: new Float32Array(norm), count: pos.length / 3 }
}

/** Builds a flat circular quad in the disc plane. @param {number} x0 @param {number} y0 @param {number} x1 @param {number} y1 @param {number} z */
function makeQuad(x0, y0, x1, y1, z) {
  const pos = new Float32Array([x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z])
  const norm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])
  return { pos, norm, count: 6 }
}

/** Builds a low-poly cylinder for the central spindle hub. @param {number} cx @param {number} cy @param {number} r @param {number} z0 @param {number} z1 @param {number} [segs] */
function makeHub(cx, cy, r, z0, z1, segs = 24) {
  /** @type {number[]} */
  const pos = []
  /** @type {number[]} */
  const norm = []
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2
    const a1 = ((i + 1) / segs) * Math.PI * 2
    const [c0, s0, c1, s1] = [Math.cos(a0), Math.sin(a0), Math.cos(a1), Math.sin(a1)]
    // Top cap
    pos.push(cx, cy, z1, cx + c0 * r, cy + s0 * r, z1, cx + c1 * r, cy + s1 * r, z1)
    norm.push(0, 0, 1, 0, 0, 1, 0, 0, 1)
    // Side
    pos.push(
      cx + c0 * r, cy + s0 * r, z0, cx + c1 * r, cy + s1 * r, z0, cx + c1 * r, cy + s1 * r, z1,
      cx + c0 * r, cy + s0 * r, z0, cx + c1 * r, cy + s1 * r, z1, cx + c0 * r, cy + s0 * r, z1
    )
    norm.push(c0, s0, 0, c1, s1, 0, c1, s1, 0, c0, s0, 0, c1, s1, 0, c0, s0, 0)
  }
  return { pos: new Float32Array(pos), norm: new Float32Array(norm), count: pos.length / 3 }
}

/** @param {WebGL2RenderingContext} gl @param {string} vsSrc @param {string} fsSrc */
function makeProgram(gl, vsSrc, fsSrc) {
  const compile = (/** @type {number} */ type, /** @type {string} */ src) => {
    const s = /** @type {WebGLShader} */ (gl.createShader(type))
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader compile failed')
    return s
  }
  const p = /** @type {WebGLProgram} */ (gl.createProgram())
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc))
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'program link failed')
  return p
}

/** @param {WebGL2RenderingContext} gl @param {{ pos: Float32Array, norm: Float32Array, count: number }} geo */
function makeVao(gl, geo) {
  const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray())
  gl.bindVertexArray(vao)
  const pb = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, pb)
  gl.bufferData(gl.ARRAY_BUFFER, geo.pos, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
  const nb = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, nb)
  gl.bufferData(gl.ARRAY_BUFFER, geo.norm, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(1)
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0)
  gl.bindVertexArray(null)
  return { vao, count: geo.count }
}

// --- Boot the standalone interactive stage --------------------------------------------------------

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('stage'))
const maybeGl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' })
if (!maybeGl) throw new Error('WebGL2 is required for tools/dj-feel.html')
/** @type {WebGL2RenderingContext} */
const gl = maybeGl

const discProg = makeProgram(gl, VS, DISC_FS)
const caseProg = makeProgram(gl, VS, CASE_FS)

// Geometry: open jewel case tray + walls + open lid (swung 158 deg to the left) + spindle + CD disc.
const trayMesh = makeVao(gl, makeBox(-7.1, -6.25, -0.58, 7.1, 6.25, 0.04))
const wallTop = makeVao(gl, makeBox(-7.1, 6.1, -0.58, 7.1, 6.28, 0.42))
const wallBot = makeVao(gl, makeBox(-7.1, -6.28, -0.58, 7.1, -6.1, 0.42))
const wallRight = makeVao(gl, makeBox(6.92, -6.25, -0.58, 7.1, 6.25, 0.42))
const spineMesh = makeVao(gl, makeBox(-7.1, -6.25, -0.58, -5.65, 6.25, 0.42))
const lidMesh = makeVao(gl, makeBox(-6.35, -6.22, -0.1, 6.35, 6.22, 0.14))
const hubMesh = makeVao(gl, makeHub(DISC_CX, DISC_CY, DISC_R * 0.15, 0.02, 0.36))
const discMesh = makeVao(gl, makeQuad(DISC_CX - DISC_R, DISC_CY - DISC_R, DISC_CX + DISC_R, DISC_CY + DISC_R, DISC_Z))

// Upload made-up CD print texture.
const printCanvas = paintMadeUpDisc()
const printTex = gl.createTexture()
gl.bindTexture(gl.TEXTURE_2D, printTex)
gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, printCanvas)
gl.generateMipmap(gl.TEXTURE_2D)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

// Reduced-motion & Android haptics bridge.
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const vibrate = matchMedia('(pointer: coarse)').matches && 'vibrate' in navigator ? (/** @type {number} */ ms) => navigator.vibrate(ms) : null

/** @type {{ type: string, deltaSeconds?: number, atMs?: number }[]} */
const contractLog = []
const turntable = createTurntable({
  playing: true,
  vibrate,
  still: () => reducedMotion.matches,
  deck: {
    grab: () => contractLog.push({ type: 'grab' }),
    turn: (deltaSeconds, atMs) => {
      contractLog.push({ type: 'turn', deltaSeconds, atMs })
      if (contractLog.length > 200) contractLog.shift()
    },
    release: () => contractLog.push({ type: 'release' })
  }
})

// Camera & jewel-case orbit state (yaw/pitch/zoom).
let yaw = 0.08
let pitch = -0.10
let yawGoal = yaw
let pitchGoal = pitch
let yawV = 0
let pitchV = 0
let zoom = 1
let panX = 0
let panY = 0
let touchNormX = 0
let touchNormY = 0

let viewW = 1
let viewH = 1
const FOV = (38 * Math.PI) / 180
const CAM_Z = 24.5

function cameraPos() {
  return [-panX * 6, -panY * 6, CAM_Z / zoom]
}

/** Computes current model matrix for the open jewel case (orbit + subtle fingertip yield). @param {ReturnType<typeof turntable.state>} st */
function caseMatrixOf(st) {
  // Centre the disc cleanly in the viewport while keeping the open lid visible to the left.
  const shift = mat4Translate(1.15, 0, -st.caseSink)
  const rotY = mat4RotY(yaw + st.caseTiltY)
  const rotX = mat4RotX(pitch + st.caseTiltX)
  return mat4Mul(shift, mat4Mul(rotY, rotX))
}

/** Ray-casts a CSS pixel point onto the 3D plane of the CD disc. @param {number} clientX @param {number} clientY */
function projectToDisc(clientX, clientY) {
  const rect = canvas.getBoundingClientRect()
  const ndcX = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
  const ndcY = 1 - ((clientY - rect.top) / Math.max(1, rect.height)) * 2
  const aspect = Math.max(1, rect.width) / Math.max(1, rect.height)
  const tanHalf = Math.tan(FOV / 2)
  const rayDirWorld = [ndcX * aspect * tanHalf, ndcY * tanHalf, -1]
  const cam = cameraPos()

  const st = turntable.state()
  const invModel = mat4InvertRigid(caseMatrixOf(st))
  const ro = transformPoint(invModel, cam[0], cam[1], cam[2])
  const rd = transformDir(invModel, rayDirWorld[0], rayDirWorld[1], rayDirWorld[2])
  if (Math.abs(rd[2]) < 1e-5) return null
  const t = (DISC_Z - ro[2]) / rd[2]
  if (t <= 0) return null
  const lx = ro[0] + rd[0] * t - DISC_CX
  const ly = ro[1] + rd[1] * t - DISC_CY
  const nx = lx / DISC_R
  const ny = ly / DISC_R
  const r = Math.hypot(nx, ny)
  return { x: nx, y: ny, onDisc: r <= 1 && r >= HUB_RADIUS }
}

let lastTapTime = -Infinity
const pointer = createDiscPointer({
  turntable,
  projectToDisc,
  onOrbit(dx, dy) {
    yawGoal = Math.max(-0.85, Math.min(0.85, yawGoal + dx * 0.0065))
    pitchGoal = Math.max(-0.65, Math.min(0.65, pitchGoal + dy * 0.0065))
  },
  onPinch(scale, dx, dy) {
    zoom = Math.max(0.85, Math.min(2.6, zoom * scale))
    panX = Math.max(-1.2, Math.min(1.2, panX + (dx / Math.max(1, viewW)) * 2))
    panY = Math.max(-1.2, Math.min(1.2, panY - (dy / Math.max(1, viewH)) * 2))
  }
})

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId)
  const hit = projectToDisc(e.clientX, e.clientY)
  if (hit) {
    touchNormX = hit.x
    touchNormY = hit.y
  }
  const mode = pointer.down({ id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp })
  canvas.classList.toggle('grabbing-disc', mode === 'disc')
  canvas.classList.toggle('orbiting', mode === 'orbit')
  if (mode === 'orbit' && e.timeStamp - lastTapTime < 280) {
    // Double-tap outside the disc gently resets camera view.
    yawGoal = 0.08
    pitchGoal = -0.10
    zoom = 1
    panX = 0
    panY = 0
  }
  if (mode === 'orbit') lastTapTime = e.timeStamp
})

canvas.addEventListener('pointermove', (e) => {
  const hit = projectToDisc(e.clientX, e.clientY)
  if (hit) {
    touchNormX = hit.x
    touchNormY = hit.y
  }
  const mode = pointer.move({ id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp })
  if (mode === 'idle') {
    canvas.classList.toggle('over-disc', Boolean(hit?.onDisc))
  }
})

/** @param {PointerEvent} e @param {boolean} cancel */
function finishPointer(e, cancel) {
  const mode = pointer.up({ id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp, cancel })
  canvas.classList.toggle('grabbing-disc', mode === 'disc')
  canvas.classList.toggle('orbiting', mode === 'orbit')
}
canvas.addEventListener('pointerup', (e) => finishPointer(e, false))
canvas.addEventListener('pointercancel', (e) => finishPointer(e, true))

// Wheel zooms smoothly on desktop.
canvas.addEventListener('wheel', (e) => {
  e.preventDefault()
  zoom = Math.max(0.85, Math.min(2.6, zoom * Math.exp(-e.deltaY * 0.0012)))
}, { passive: false })

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  viewW = Math.max(1, canvas.clientWidth)
  viewH = Math.max(1, canvas.clientHeight)
  canvas.width = Math.round(viewW * dpr)
  canvas.height = Math.round(viewH * dpr)
}
window.addEventListener('resize', resize)
resize()

/** @param {WebGLProgram} prog @param {string} name */
const loc = (prog, name) => gl.getUniformLocation(prog, name)

/** Renders one frame at wall clock `nowMs` (or explicit `dtSec` when driven deterministically). @param {number} dtSec @param {number} nowMs */
function draw(dtSec, nowMs) {
  ;[yaw, yawV] = springStep(yaw, yawV, yawGoal, 11, dtSec)
  ;[pitch, pitchV] = springStep(pitch, pitchV, pitchGoal, 11, dtSec)
  const st = turntable.step(dtSec, nowMs)

  gl.viewport(0, 0, canvas.width, canvas.height)
  gl.clearColor(0.02, 0.02, 0.028, 1)
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  gl.enable(gl.DEPTH_TEST)

  const aspect = canvas.width / Math.max(1, canvas.height)
  const proj = mat4Perspective(FOV, aspect, 1, 200)
  const cam = cameraPos()
  const view = mat4Translate(-cam[0], -cam[1], -cam[2])
  const viewProj = mat4Mul(proj, view)
  const model = caseMatrixOf(st)

  // Open lid hinged along spine x = -6.35, swung open ~156 deg to the left.
  const lidModel = mat4Mul(
    model,
    mat4Mul(mat4Translate(-6.35, 0, 0.1), mat4Mul(mat4RotY(-2.72), mat4Translate(6.35, 0, 0)))
  )

  /** @param {{ vao: WebGLVertexArrayObject, count: number }} mesh @param {Float32Array} m @param {[number, number, number, number]} base @param {number} kind */
  const drawCase = (mesh, m, base, kind) => {
    gl.useProgram(caseProg)
    gl.uniformMatrix4fv(loc(caseProg, 'uModel'), false, m)
    gl.uniformMatrix4fv(loc(caseProg, 'uViewProj'), false, viewProj)
    gl.uniform3fv(loc(caseProg, 'uCamPos'), cam)
    gl.uniform4fv(loc(caseProg, 'uBase'), base)
    gl.uniform1f(loc(caseProg, 'uKind'), kind)
    gl.bindVertexArray(mesh.vao)
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count)
  }

  // Opaque-ish dark tray & spindle hub first.
  gl.disable(gl.BLEND)
  drawCase(trayMesh, model, [0.028, 0.030, 0.036, 1.0], 0)
  drawCase(hubMesh, model, [0.055, 0.058, 0.068, 1.0], 2)

  // The protagonist: the spinning CD disc.
  gl.useProgram(discProg)
  gl.uniformMatrix4fv(loc(discProg, 'uModel'), false, model)
  gl.uniformMatrix4fv(loc(discProg, 'uViewProj'), false, viewProj)
  gl.uniform3fv(loc(discProg, 'uCamPos'), cam)
  gl.uniform2f(loc(discProg, 'uDisc'), DISC_CX, DISC_CY)
  gl.uniform1f(loc(discProg, 'uRadius'), DISC_R)
  gl.uniform1f(loc(discProg, 'uSpin'), st.angle)
  gl.uniform1f(loc(discProg, 'uBlurAngle'), st.blurAngle)
  gl.uniform1f(loc(discProg, 'uShine'), st.shine)
  gl.uniform1f(loc(discProg, 'uSpeedMag'), Math.min(1, Math.abs(st.rate) / 5))
  gl.uniform2f(loc(discProg, 'uTouch'), touchNormX, touchNormY)
  gl.uniform1f(loc(discProg, 'uGrab'), st.grabbing ? 1 : 0)
  gl.activeTexture(gl.TEXTURE0)
  gl.bindTexture(gl.TEXTURE_2D, printTex)
  gl.uniform1i(loc(discProg, 'uPrint'), 0)
  gl.bindVertexArray(discMesh.vao)
  gl.drawArrays(gl.TRIANGLES, 0, discMesh.count)

  // Translucent clear jewel case walls, spine & open lid on top.
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  gl.depthMask(false)
  drawCase(wallTop, model, [0.08, 0.09, 0.11, 0.34], 1)
  drawCase(wallBot, model, [0.08, 0.09, 0.11, 0.34], 1)
  drawCase(wallRight, model, [0.08, 0.09, 0.11, 0.34], 1)
  drawCase(spineMesh, model, [0.06, 0.07, 0.09, 0.45], 1)
  drawCase(lidMesh, lidModel, [0.055, 0.062, 0.078, 0.24], 1)
  gl.depthMask(true)
  gl.disable(gl.BLEND)
  return st
}

let frozen = false
let lastFrame = performance.now()
function loop(/** @type {number} */ now) {
  if (!frozen) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000))
    lastFrame = now
    draw(dt, now)
  }
  requestAnimationFrame(loop)
}
requestAnimationFrame(loop)

// Programmatic hook for tools/dj-feel.mjs deterministic demo recording & verification.
;/** @type {any} */ (window).djFeel = {
  freeze(/** @type {boolean} */ on) { frozen = on },
  step(/** @type {number} */ dtSec, /** @type {number} */ nowMs) { return draw(dtSec, nowMs) },
  pointer,
  turntable,
  projectToDisc,
  /** Converts normalized disc (nx, ny) back to CSS pixel coordinates for scripted demo gestures. */
  discToClient(/** @type {number} */ nx, /** @type {number} */ ny) {
    const rect = canvas.getBoundingClientRect()
    const aspect = Math.max(1, rect.width) / Math.max(1, rect.height)
    const proj = mat4Perspective(FOV, aspect, 1, 200)
    const cam = cameraPos()
    const viewProj = mat4Mul(proj, mat4Translate(-cam[0], -cam[1], -cam[2]))
    const model = caseMatrixOf(turntable.state())
    const world = transformPoint(model, DISC_CX + nx * DISC_R, DISC_CY + ny * DISC_R, DISC_Z)
    const clipX = viewProj[0] * world[0] + viewProj[4] * world[1] + viewProj[8] * world[2] + viewProj[12]
    const clipY = viewProj[1] * world[0] + viewProj[5] * world[1] + viewProj[9] * world[2] + viewProj[13]
    const clipW = viewProj[3] * world[0] + viewProj[7] * world[1] + viewProj[11] * world[2] + viewProj[15]
    return {
      x: rect.left + ((clipX / clipW) * 0.5 + 0.5) * rect.width,
      y: rect.top + (0.5 - (clipY / clipW) * 0.5) * rect.height
    }
  },
  setTouchVisual(/** @type {number} */ nx, /** @type {number} */ ny) {
    touchNormX = nx
    touchNormY = ny
  },
  contractLog
}
