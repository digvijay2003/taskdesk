// The one short form of a count (lib/count.mjs): the shared cases the phone apps run too.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decimalSep, shortCount } from '../lib/count.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { cases } = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'count.cases.json'), 'utf8'))

test('the shared cases', () => {
  for (const c of cases) assert.equal(shortCount(c.n, { sep: c.sep }), c.text, c.name)
})

test('places(unit) sets the decimals of a chart axis; decimalSep follows the language', () => {
  assert.equal(shortCount(122500, { places: () => 1 }), '122.5k')
  assert.equal(shortCount(0.25, { places: () => 2 }), '0.25')
  assert.equal(decimalSep('de'), ',')
  assert.equal(decimalSep('en'), '.')
})
