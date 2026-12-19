// With F11, Edge keeps its own bar at the top of the screen: it comes over the page when the mouse goes there, and takes
// the clicks, and the page is told nothing. So the words and the menu go under it. In the full screen a page asks for
// there is no such bar.

/** Its tabs and its address, in the screen's points whatever the page's zoom. Measured in Edge 159; web/tools/edge.mjs looks after it. */
const BAR = 80
/** Already over the letters, in their row. */
const OVER = 16

function follow() {
  const bar = /\bEdg\//.test(navigator.userAgent) && matchMedia('(display-mode: fullscreen)').matches && !document.fullscreenElement
  const { style } = document.documentElement
  if (bar) style.setProperty('--top', `${Math.round((BAR * innerWidth) / outerWidth) - OVER}px`)
  else style.removeProperty('--top')
}
export function keepUnderBar() {
  for (const what of ['resize', 'fullscreenchange']) addEventListener(what, follow)
  matchMedia('(display-mode: fullscreen)').addEventListener('change', follow)
  follow()
}
