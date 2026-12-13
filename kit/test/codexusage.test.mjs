import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { codexUsageRows } from '../lib/codexusage.mjs'

const thread = '01a2646a-71da-7d60-aff6-2ff2827872dd'
const turn = '01a2646a-77d8-7360-bf79-5152acdd9d24'
const name = `rollout-2026-12-11T14-53-47-${thread}.jsonl`
const started = JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } })
const receipt = {
  thread_id: thread, turn_id: turn, response_id: 'resp_a', model: 'gpt-test',
  usage: { input_tokens: 100, cached_input_tokens: 30, cache_write_input_tokens: 10, output_tokens: 17, reasoning_output_tokens: 5 },
  thread_token_usage: { input_tokens: 8000 }, turn_token_usage: { input_tokens: 800 },
}
const line = (overrides = {}, timestamp) => JSON.stringify({ type: 'token_usage_record', timestamp, payload: { ...receipt, ...overrides } })
const expected = { id: 'resp_a', model: 'gpt-test', input: 60, cached: 30, written: 10, output: 17 }

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-codex-usage-')))
  const home = path.join(dir, '.codex')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const old = process.env.CODEX_HOME
  process.env.CODEX_HOME = home
  t.after(() => { if (old === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = old })
  const parent = path.join(home, 'sessions', '2026', '12', '11')
  fs.mkdirSync(parent, { recursive: true })
  return { dir, home, parent, file: path.join(parent, name) }
}

test('returns each response of this turn once, with disjoint input and output counts', async t => {
  const { file } = fixture(t)
  const timestamp = '2026-12-10T23:59:59.123Z'
  const lines = [started, line({ turn_id: thread }), line({ thread_id: turn }), line(), line(),
    line({ response_id: 'resp_b', usage: { input_tokens: 9, cached_input_tokens: 0, output_tokens: 2 } }, timestamp),
    line({ model: 'text that is not a model id' }), line({ usage: {} }), line({ usage: { ...receipt.usage, output_tokens: -7 } }),
    line({ usage: { ...receipt.usage, cached_input_tokens: 100, cache_write_input_tokens: 20 } }),
    line({ usage: { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 } }), '{"incomplete":']
  fs.writeFileSync(file, lines.join('\n'))
  const result = [expected, { id: 'resp_b', model: 'gpt-test', input: 9, cached: 0, written: 0, output: 2, at: Date.parse(timestamp) }]
  assert.deepEqual(await codexUsageRows(file, thread, turn), result)
  const largeLine = JSON.stringify({ type: 'response_item', payload: { text: 'x'.repeat(150000) } })
  for (const history of [[largeLine, ...lines], [...lines, largeLine, '']]) {
    fs.writeFileSync(file, history.join('\n'))
    assert.deepEqual(await codexUsageRows(file, thread, turn), result)
  }
})

test('accepts only the matching regular rollout inside the person’s Codex sessions', async t => {
  const { file, parent, dir, home } = fixture(t)
  const outside = path.join(dir, name)
  fs.writeFileSync(outside, line())
  assert.deepEqual(await codexUsageRows(file, thread, turn), [])
  assert.deepEqual(await codexUsageRows(outside, thread, turn), [])
  fs.symlinkSync(outside, file)
  assert.deepEqual(await codexUsageRows(file, thread, turn), [])
  fs.unlinkSync(file)
  fs.rmdirSync(parent)
  fs.symlinkSync(dir, parent)
  assert.deepEqual(await codexUsageRows(file, thread, turn), [])
  fs.unlinkSync(parent)
  fs.mkdirSync(parent)
  fs.writeFileSync(file, line())
  assert.deepEqual(await codexUsageRows(file, turn, turn), [])
  assert.deepEqual(await codexUsageRows(file, thread, '../other'), [])
  const rewritten = file.replace('.jsonl', '_' + turn + '.jsonl')
  fs.renameSync(file, rewritten)
  assert.deepEqual(await codexUsageRows(rewritten, thread, turn), [expected])
  fs.renameSync(rewritten, file)
  fs.renameSync(home, home + '-moved')
  fs.symlinkSync(home + '-moved', home)
  assert.deepEqual(await codexUsageRows(file, thread, turn), [])
})

test('accepts equivalent spellings above the configured home', async t => {
  const { dir, file, home } = fixture(t)
  const alias = path.join(dir, 'alias')
  fs.symlinkSync(dir, alias, 'dir')
  const aliasedFile = path.join(alias, path.relative(dir, file))
  fs.writeFileSync(file, line())
  assert.deepEqual(await codexUsageRows(aliasedFile, thread, turn), [expected])
  process.env.CODEX_HOME = path.join(alias, path.basename(home))
  assert.deepEqual(await codexUsageRows(file, thread, turn), [expected])
})
