// SPDX-License-Identifier: GPL-3.0-or-later
// The few pictures on the buttons of both panels, drawn in the button's own colour.

const SVG_NS = 'http://www.w3.org/2000/svg'

/** @type {Record<string, Array<[string, Record<string, string>]>>} */
const ICONS = {
  prev: [
    ['rect', { x: '3', y: '3', width: '1.6', height: '10', rx: '0.8', fill: 'currentColor' }],
    ['path', { d: 'M12.6 3.5a.7.7 0 0 1 1.05.61v7.78a.7.7 0 0 1-1.05.61L5.85 8.61a.7.7 0 0 1 0-1.22L12.6 3.5Z', fill: 'currentColor' }]
  ],
  next: [
    ['path', { d: 'M3.4 3.5a.7.7 0 0 0-1.05.61v7.78a.7.7 0 0 0 1.05.61l6.75-3.89a.7.7 0 0 0 0-1.22L3.4 3.5Z', fill: 'currentColor' }],
    ['rect', { x: '11.4', y: '3', width: '1.6', height: '10', rx: '0.8', fill: 'currentColor' }]
  ],
  play: [
    ['path', { d: 'M5.2 3.1a.75.75 0 0 1 1.13-.65l7.2 4.4a.75.75 0 0 1 0 1.3l-7.2 4.4a.75.75 0 0 1-1.13-.65V3.1Z', fill: 'currentColor' }]
  ],
  pause: [
    ['rect', { x: '4', y: '3', width: '2.7', height: '10', rx: '0.9', fill: 'currentColor' }],
    ['rect', { x: '9.3', y: '3', width: '2.7', height: '10', rx: '0.9', fill: 'currentColor' }]
  ],
  volume: [
    ['path', { d: 'M2.5 6.2h2.4l3.3-2.7a.5.5 0 0 1 .8.4v8.2a.5.5 0 0 1-.8.4L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z', fill: 'currentColor' }],
    ['path', { d: 'M11.2 5.7a3.2 3.2 0 0 1 0 4.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }],
    ['path', { d: 'M13 4a5.6 5.6 0 0 1 0 8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35', 'stroke-linecap': 'round' }]
  ],
  muted: [
    ['path', { d: 'M2.5 6.2h2.4l3.3-2.7a.5.5 0 0 1 .8.4v8.2a.5.5 0 0 1-.8.4L4.9 9.8H2.5a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z', fill: 'currentColor' }],
    ['path', { d: 'M11.1 6.1l3.2 3.8M14.3 6.1l-3.2 3.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }]
  ],
  back: [
    ['path', { d: 'M13 8H3.2M7.2 3.8 3 8l4.2 4.2', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }]
  ],
  menu: [
    ['path', { d: 'M2.6 5.4h10.8M2.6 10.6h10.8', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round' }]
  ]
}

/** @param {string} tag */
function createSvgNode(tag) {
  return typeof document.createElementNS === 'function'
    ? document.createElementNS(SVG_NS, tag)
    : document.createElement(tag)
}

/** @param {string} name */
function makeIcon(name) {
  const svg = createSvgNode('svg')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  for (const [tag, attrs] of ICONS[name] ?? []) {
    const child = createSvgNode(tag)
    for (const [k, v] of Object.entries(attrs)) child.setAttribute(k, v)
    svg.append(child)
  }
  return svg
}

/** @param {HTMLElement} button @param {string} iconName */
export function setButtonIcon(button, iconName) {
  if (button.dataset?.icon === iconName) return
  button.textContent = ''
  if (Array.isArray(button.children)) button.children.length = 0
  button.append(makeIcon(iconName))
  if (button.dataset) button.dataset.icon = iconName
}
