// How loud each thing sounds, so that going from the signature to a disc, and from one disc to another, is no jump.
// The signature is at -18 LUFS. The recordings came from -12 to -27.

/** What every track is heard at with the volume where the app leaves it, in LUFS. */
export const AIM = -20
/** The app's volume for who never touched it. */
export const USUAL = 0.8
const decibels = (/** @type {number} */ times) => 20 * Math.log10(times)
/** The ear hears ratios, not amounts. */
const curve = (/** @type {number} */ level) => level ** 3

/** What a track needs to be heard at the aim, in decibels. @param {number} lufs how loud its file is */
export const gainOf = (lufs) => Math.round((AIM - decibels(curve(USUAL)) - lufs) * 10) / 10
/** What a media element is set to. It cannot make a file louder than it is. @param {number} level the page's volume @param {number} gain */
export const volumeFor = (level, gain) => Math.min(1, curve(level) * 10 ** (gain / 20))
