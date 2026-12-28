// SPDX-License-Identifier: GPL-3.0-or-later
// Tests for the standalone, one-time holiday greeting card overlay.

import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HOLIDAY_AVATAR_DATA_URL,
  HOLIDAY_GREETING,
  HOLIDAY_STORAGE_KEY,
  HOLIDAY_STYLE_ID,
  mountHolidayCard
} from '../../panel/src/local/holiday-card.js'

function makeNode(tagName) {
  const listeners = new Map()
  const attrs = new Map()
  const children = []
  return {
    tagName: tagName.toUpperCase(),
    id: '',
    className: '',
    textContent: '',
    type: '',
    src: '',
    alt: '',
    width: 0,
    height: 0,
    hidden: false,
    focused: false,
    dataset: {},
    children,
    append(...nodes) {
      children.push(...nodes)
    },
    setAttribute(k, v) {
      attrs.set(k, String(v))
    },
    getAttribute(k) {
      return attrs.get(k) ?? null
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type)
      if (!list) return
      const idx = list.indexOf(fn)
      if (idx >= 0) list.splice(idx, 1)
    },
    dispatchEvent(event) {
      for (const fn of [...(listeners.get(event.type) ?? [])]) {
        fn.call(this, event)
      }
      return true
    },
    focus() {
      this.focused = true
    },
    listenerCount(type) {
      return (listeners.get(type) ?? []).length
    }
  }
}

function findByClass(node, className) {
  if (node?.className === className) return node
  for (const child of node?.children ?? []) {
    const found = findByClass(child, className)
    if (found) return found
  }
  return null
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null
    },
    setItem(key, value) {
      map.set(key, String(value))
    }
  }
}

function withMockDom(fn) {
  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  const head = makeNode('head')
  const root = makeNode('div')
  const winListeners = new Map()
  globalThis.document = {
    head,
    createElement: (tag) => makeNode(tag)
  }
  globalThis.window = {
    matchMedia: () => ({ matches: true }),
    addEventListener(type, handler) {
      if (!winListeners.has(type)) winListeners.set(type, [])
      winListeners.get(type).push(handler)
    },
    removeEventListener(type, handler) {
      const list = winListeners.get(type)
      if (!list) return
      const idx = list.indexOf(handler)
      if (idx >= 0) list.splice(idx, 1)
    },
    dispatchEvent(event) {
      for (const handler of [...(winListeners.get(event.type) ?? [])]) {
        handler(event)
      }
    },
    listenerCount(type) {
      return (winListeners.get(type) ?? []).length
    }
  }
  try {
    return fn({ head, root })
  } finally {
    globalThis.document = prevDoc
    globalThis.window = prevWin
  }
}

test('first open renders wrapped state, click unwraps greeting + embedded avatar, dismiss persists and cleans up', () => {
  withMockDom(({ head, root }) => {
    const storage = makeMemoryStorage()
    const dispose = mountHolidayCard(root, { storage, reducedMotion: true })

    // Scoped <style> and wrapped card are mounted.
    assert.equal(head.children.length, 1)
    assert.equal(head.children[0].id, HOLIDAY_STYLE_ID)
    const backdrop = findByClass(root, 'sw-holiday-backdrop')
    assert.ok(backdrop)
    assert.equal(backdrop.dataset.state, 'wrapped')

    const wrapBtn = findByClass(backdrop, 'sw-holiday-wrap')
    const revealEl = findByClass(backdrop, 'sw-holiday-reveal')
    assert.ok(wrapBtn)
    assert.equal(wrapBtn.hidden, false)
    assert.equal(revealEl.hidden, true)
    assert.equal(storage.getItem(HOLIDAY_STORAGE_KEY), null)

    // Click unwraps to reveal the greeting and embedded base64 PNG avatar (zero network URLs).
    wrapBtn.dispatchEvent({ type: 'click' })
    assert.equal(wrapBtn.hidden, true)
    assert.equal(revealEl.hidden, false)
    assert.equal(backdrop.dataset.state, 'unwrapped')

    const greeting = findByClass(revealEl, 'sw-holiday-greeting')
    const avatar = findByClass(revealEl, 'sw-holiday-avatar')
    assert.equal(greeting.textContent, HOLIDAY_GREETING)
    assert.equal(avatar.src, HOLIDAY_AVATAR_DATA_URL)
    assert.match(avatar.src, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/)
    assert.equal(avatar.width, 28)
    assert.equal(avatar.height, 28)

    // Dismissing sets localStorage and removes both overlay and injected <style>.
    const dismissBtn = findByClass(revealEl, 'sw-holiday-dismiss')
    dismissBtn.dispatchEvent({ type: 'click', stopPropagation() {} })
    assert.equal(storage.getItem(HOLIDAY_STORAGE_KEY), '1')
    assert.equal(root.children.length, 0)
    assert.equal(head.children.length, 0)
    assert.equal(globalThis.window.listenerCount('keydown'), 0)

    // Calling dispose after dismiss is a safe no-op.
    dispose()
  })
})

test('second mount is a no-op when already unwrapped in localStorage', () => {
  withMockDom(({ head, root }) => {
    const storage = makeMemoryStorage({ [HOLIDAY_STORAGE_KEY]: '1' })
    const dispose = mountHolidayCard(root, { storage })
    assert.equal(root.children.length, 0)
    assert.equal(head.children.length, 0)
    assert.equal(globalThis.window.listenerCount('keydown'), 0)
    dispose()
  })
})

test('Escape dismisses revealed card and dispose cleans up an active wrapped card', () => {
  withMockDom(({ head, root }) => {
    const storage = makeMemoryStorage()
    const dispose1 = mountHolidayCard(root, { storage, reducedMotion: true })
    const wrapBtn = findByClass(root, 'sw-holiday-wrap')
    wrapBtn.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} })
    assert.equal(findByClass(root, 'sw-holiday-reveal').hidden, false)

    globalThis.window.dispatchEvent({ type: 'keydown', key: 'Escape', preventDefault() {} })
    assert.equal(storage.getItem(HOLIDAY_STORAGE_KEY), '1')
    assert.equal(root.children.length, 0)
    assert.equal(head.children.length, 0)
    dispose1()

    // Fresh mount without dismissal: dispose() removes overlay, style, and listeners without persisting.
    const freshStorage = makeMemoryStorage()
    const dispose2 = mountHolidayCard(root, { storage: freshStorage, unwrapMs: 500, fadeMs: 500, reducedMotion: false })
    assert.equal(root.children.length, 1)
    assert.equal(head.children.length, 1)
    dispose2()
    assert.equal(root.children.length, 0)
    assert.equal(head.children.length, 0)
    assert.equal(globalThis.window.listenerCount('keydown'), 0)
    assert.equal(freshStorage.getItem(HOLIDAY_STORAGE_KEY), null)
  })
})
