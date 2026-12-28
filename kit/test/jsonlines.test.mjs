import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { jsonLines } from '../lib/jsonlines.mjs'

test('JSON lines split only at \\n: U+2028/U+2029 inside strings and a character cut between chunks stay whole (#7801)', async () => {
  const bytes = Buffer.from('{"t":"a\u2028b\u2029ü"}\r\n{"n":2}\n{"n":3}')
  const cut = bytes.indexOf(Buffer.from('ü')) + 1
  const lines = []
  for await (const line of jsonLines(Readable.from([bytes.subarray(0, cut), bytes.subarray(cut)]))) lines.push(JSON.parse(line))
  assert.deepEqual(lines, [{ t: 'a\u2028b\u2029ü' }, { n: 2 }, { n: 3 }])
})
