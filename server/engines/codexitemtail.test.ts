// The Codex engine adapter (engines/codex/items.ts): a long command result keeps its tail on whole characters.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codexAdapter } from './codex/items.ts';

test('the kept tail of a long command result starts on a whole character', () => {
  const s = codexAdapter.createSession({ now: () => 0 });
  const updates = s.feed({
    type: 'item.completed',
    item: { id: 'c1', type: 'command_execution', command: 'ls', aggregated_output: `📅${'y'.repeat(3999)}`, status: 'completed', exit_code: 0 },
  } as never);
  const output = updates.flatMap((u) => (u.op === 'upsert' && u.item.type === 'command' ? [String(u.item.output ?? '')] : []));
  assert.equal(output.length, 1);
  assert.ok(!/^[\uDC00-\uDFFF]/.test(output[0]), 'no half of a surrogate pair at the start');
});
