import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { accountName, asciiFold } from '../lib/letters.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
// The account name rule's cases, the same the phone apps run (iOS ConnectorCatalogTests, Android CatalogRulesTest).
const cases = JSON.parse(fs.readFileSync(path.join(ROOT, 'web', 'letters.cases.json'), 'utf8'))

test('asciiFold drops accents and spells letters NFKD keeps, case and other characters stay', () => {
  assert.equal(asciiFold('Müller Bot'), 'Muller Bot')
  assert.equal(asciiFold('Søren Łódź'), 'Soren Lodz')
  assert.equal(asciiFold('Straße'), 'Strasse')
  // A spelled letter with an accent on it (ǿ is ø with an acute) is spelled too.
  assert.equal(asciiFold('Bjǿrn Ǽsa'), 'Bjorn AEsa')
  assert.equal(asciiFold('東京 ok'), '東京 ok')
})

test('accountName: the shared cases', () => {
  assert.ok(cases.accountName.length >= 20)
  for (const c of cases.accountName) assert.equal(accountName(c.in), c.want, c.name)
})
