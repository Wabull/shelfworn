// Which cases can be drawn at the same time. The plastic bends a copy of the picture so far, and that
// copy is what costs: the card averages the whole picture for it, however small the case. Cases that
// do not touch share one. Pure: node --test can check it.

/** Left, bottom, width and height, in pixels. @typedef {[number, number, number, number]} Rect */
/** `own`: the pixels a case draws on; `rect`: those and the ones around them that its plastic shows; `alone`: it shares with nobody. @typedef {{ own: Rect, rect: Rect, alone?: boolean }} Covers */

/** @param {Rect} a @param {Rect} b */
export const touch = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]

/**
 * Puts cases in layers to be drawn one after another, with the same picture as case by case: each is
 * in a later layer than all those before it that it touches. @template {Covers} T
 * @param {T[]} cases in the order they would be drawn, the farthest first @returns {T[][]}
 */
export function inLayers(cases) {
  /** @type {T[][]} */
  const layers = []
  for (const c of cases) {
    let at = layers.length
    while (at > 0 && !layers[at - 1].some((b) => c.alone || b.alone || touch(c.own, b.rect) || touch(c.rect, b.own))) at--
    ;(layers[at] ??= []).push(c)
  }
  return layers
}

/** The smallest that has them all in it. @param {Rect[]} rects @returns {Rect} */
export function around(rects) {
  const [x, y] = [0, 1].map((k) => Math.min(...rects.map((r) => r[k])))
  return [x, y, Math.max(...rects.map((r) => r[0] + r[2])) - x, Math.max(...rects.map((r) => r[1] + r[3])) - y]
}
