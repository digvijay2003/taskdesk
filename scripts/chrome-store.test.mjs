import assert from 'node:assert/strict'
import test from 'node:test'
import { itemIdOf } from './chrome-store.mjs'

test('itemIdOf reads CHROME_STORE_ID and CHROME_BETA_ID from the real server/chromestore.ts', () => {
  assert.match(itemIdOf('stable'), /^[a-p]{32}$/)
  assert.match(itemIdOf('beta'), /^[a-p]{32}$/)
  assert.notEqual(itemIdOf('stable'), itemIdOf('beta'))
})

test('itemIdOf accepts both annotated and unannotated TypeScript declarations', () => {
  const plain = "export const CHROME_STORE_ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';\nexport const CHROME_BETA_ID = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';\n"
  const typed = "export const CHROME_STORE_ID: string = 'cccccccccccccccccccccccccccccccc';\nexport const CHROME_BETA_ID: string = 'dddddddddddddddddddddddddddddddd';\n"
  assert.equal(itemIdOf('stable', plain), 'a'.repeat(32))
  assert.equal(itemIdOf('beta', plain), 'b'.repeat(32))
  assert.equal(itemIdOf('stable', typed), 'c'.repeat(32))
  assert.equal(itemIdOf('beta', typed), 'd'.repeat(32))
})
