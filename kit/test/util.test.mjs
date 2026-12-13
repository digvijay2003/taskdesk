// slug() in lib/util.mjs. Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { slug } from '../lib/util.mjs'

test('slug: plain titles', () => {
  assert.equal(slug('Hello World'), 'hello-world')
  assert.equal(slug('  --Zoom Meetings!  '), 'zoom-meetings')
})

test('slug: accented letters lose the mark and keep the letter (#1157)', () => {
  assert.equal(slug('Café'), 'cafe')
  assert.equal(slug('Déjà Vu'), 'deja-vu')
  assert.equal(slug('José Müller'), 'jose-muller')
})
