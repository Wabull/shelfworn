// Measured in seconds. A chunk can overshoot each refill threshold by its full length.
export const HISTORY = 20
export const CHUNK = 2

/** @param {number} ahead @param {number} hz */
export const capacity = (ahead, hz) => Math.round((HISTORY + ahead + 2 * CHUNK) * hz)
