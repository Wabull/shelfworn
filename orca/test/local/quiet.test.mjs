// SPDX-License-Identifier: GPL-3.0-or-later
// The controls that come and go, and their menu (orca/panel/src/shared/quiet.js).

import assert from 'node:assert/strict'
import test from 'node:test'
import { createQuiet } from '../../panel/src/shared/quiet.js'

class Node extends EventTarget {
  /** @type {Record<string, string>} */ dataset = {}
  attributes = new Map()
  hidden = false
  focused = 0
  /** @type {any} */ modal = null
  /** @param {Node[]} children */
  constructor(...children) { super(); this.children = children }
  /** @param {any} other @returns {boolean} */
  contains(other) { return other === this || this.children.some((child) => child.contains(other)) }
  /** @param {string} name @param {string} value */
  setAttribute(name, value) { this.attributes.set(name, value) }
  /** @param {string} what */
  querySelector(what) { return what.includes('aria-modal') ? this.modal : what.startsWith('button') ? this.children[0] ?? null : null }
  focus() { this.focused++ }
}

/** @param {import('node:test').TestContext} t */
function setUp(t, { first = false } = {}) {
  const page = /** @type {any} */ (globalThis)
  const had = page.document
  page.document = Object.assign(new EventTarget(), { hidden: false })
  const home = new Node(), choice = new Node(), play = new Node()
  const menu = new Node(choice), button = new Node(), controls = new Node(play)
  const root = new Node(home, controls, button, menu)
  const quiet = createQuiet(/** @type {any} */ ({ root, controls: [controls, button], menu, button, home, first }))
  t.after(() => { quiet.dispose(); page.document = had })
  /** @param {string} type @param {any} target @param {EventTarget} [at] */
  const send = (type, target, more = {}, at = root) => {
    const event = Object.assign(new Event(type, { cancelable: true, bubbles: true }), more)
    Object.defineProperty(event, 'target', { value: target })
    let stopped = false
    event.stopPropagation = () => { stopped = true }
    at.dispatchEvent(event)
    return { stopped, prevented: event.defaultPrevented }
  }
  const key = (/** @type {string} */ name, /** @type {any} */ target = home) => send('keydown', target, { key: name }, page.document)
  return { quiet, root, home, menu, button, choice, controls, play, send, key }
}

test('the controls come at first and with a key, and a tap on nothing sends them away and brings them', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { quiet, root, home, send, key } = setUp(t)
  assert.equal(root.dataset.quiet, 'false')
  send('pointerdown', home, { pointerType: 'touch' })
  quiet.tapped()
  assert.equal(root.dataset.quiet, 'true')
  quiet.tapped()
  assert.equal(root.dataset.quiet, 'false')
  assert.equal(root.dataset.coming, 'true', 'the touch that brings them cannot press them')
  t.mock.timers.tick(350)
  assert.equal(root.dataset.coming, 'false')
  quiet.tapped()
  key('Shift')
  assert.equal(root.dataset.quiet, 'true')
  key('ArrowRight')
  assert.equal(root.dataset.quiet, 'false')
})

test('the menu opens with its button or O, takes the focus, and Escape gives it back', (t) => {
  const { quiet, menu, button, choice, home, key } = setUp(t)
  assert.equal(menu.hidden, true)
  button.dispatchEvent(new Event('click'))
  assert.equal(menu.hidden, false)
  assert.equal(button.attributes.get('aria-expanded'), 'true')
  assert.equal(choice.focused, 1)
  assert.equal(key('Escape', choice).prevented, true)
  assert.equal(quiet.menuOpen(), false)
  assert.equal(home.focused, 1)
  key('o')
  assert.equal(quiet.menuOpen(), true)
  key('o', choice)
  assert.equal(quiet.menuOpen(), false)
  key('o', { tagName: 'INPUT' })
  assert.equal(quiet.menuOpen(), false, 'O is a letter in a path')
})

test('a press outside the menu only shuts it, and one inside passes', (t) => {
  const { quiet, home, choice, play, send, key } = setUp(t)
  assert.equal(send('pointerdown', home, { pointerType: 'mouse' }).stopped, false)
  key('o')
  assert.equal(send('pointerdown', choice, { pointerType: 'mouse' }).stopped, false)
  assert.equal(send('pointerdown', home, { pointerType: 'mouse' }).stopped, true)
  assert.equal(quiet.menuOpen(), false)
  key('o')
  assert.equal(send('pointerdown', play, { pointerType: 'mouse' }).stopped, false, 'play is still play')
  assert.equal(quiet.menuOpen(), false)
})

test('keys do nothing below something that has to be answered first', (t) => {
  const { quiet, root, key } = setUp(t)
  root.modal = {}
  key('o')
  assert.equal(quiet.menuOpen(), false)
  assert.equal(quiet.covered(), true)
})
