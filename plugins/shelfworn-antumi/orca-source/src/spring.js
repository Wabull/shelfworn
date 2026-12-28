const RATE = 6.2

/**
 * A critically damped spring, solved exactly, so it does not depend on the frame rate. Pulled
 * somewhere else half way, it bends its path instead of starting again.
 * @param {number} value @param {number} speed @param {number} goal @param {number} dt
 * @returns {[number, number]} its value and speed after dt seconds
 */
export function pull(value, speed, goal, dt) {
  const d = value - goal
  const b = speed + RATE * d
  const decay = Math.exp(-RATE * dt)
  return [goal + (d + b * dt) * decay, (speed - RATE * b * dt) * decay]
}
