import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { VIEWS } from '../src/views/index.js'
import { GROUPS } from '../src/keys.js'
import { KEYS, languageFor, LANGUAGES, WORDS } from '../src/words.js'

test('no language lacks a text', () => {
  assert.deepEqual(Object.keys(WORDS).sort(), Object.keys(LANGUAGES).sort())
  const all = new Set(Object.values(WORDS).flatMap((w) => Object.keys(w)))
  for (const [language, words] of Object.entries(WORDS)) for (const key of all) assert.ok(/** @type {Record<string, string>} */ (words)[key]?.trim(), `${language} lacks «${key}»`)
})

test('everything the page names has its text, and the page brings none of its own', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8')
  const named = [...html.matchAll(/data-(?:word|label)="(\w+)"/g)].map((m) => m[1])
  assert.ok(named.length > 5)
  for (const key of [...named, ...VIEWS.map((v) => v.id), ...KEYS.map(([, what]) => what)]) assert.ok(key in WORDS.en, key)
  // The name of the thing is the same in every language.
  const body = html.slice(html.indexOf('<body>')).replace('<h1>Shelfworn</h1>', '').replace(/<script.*?<\/script>/gs, '').replace(/<[^>]*>/g, '')
  assert.doesNotMatch(body, /\p{L}/u)
})

test('each key is in one group of the keys screen', () => {
  assert.deepEqual(GROUPS.flatMap((g) => g.of).sort(), KEYS.map(([, what]) => what).sort())
  for (const { name } of GROUPS) assert.ok(!name || name in WORDS.es)
})

test('the browser’s language decides, and English is for everyone else', () => {
  assert.deepEqual(['es', 'es-AR', 'ES-es,en;q=0.5', 'en-US', 'pt-BR', 'est', '', undefined].map(languageFor), ['es', 'es', 'es', 'en', 'en', 'en', 'en', 'en'])
})
