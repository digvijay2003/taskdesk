// probe (acpprobe.ts): the first line of a sign-in check's output, cut at 200 for the error shown, never through an
// emoji. TASKDESK_ACP_<ID>_BIN points the agent at this Node, so the "agent" is a short script and nothing is installed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpsaid-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
delete process.env.TASKDESK_MODE;
process.env.TASKDESK_ACP_OPENCODE_SAID_BIN = process.execPath;

const { probe } = await import('./acpprobe.ts');
const { agentSpec } = await import('./acpagents.ts');

test('the first line of a failed sign-in check cut at 200 keeps a whole emoji', async () => {
  const spec = { ...agentSpec('opencode')!, id: 'opencode-said', status: ['-e', "process.stdout.write('x'.repeat(199) + '📅tail'); process.exit(1)"] };
  const r = await probe(spec, null);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'x'.repeat(199));
  assert.ok(!/[\uD800-\uDBFF]/.test(r.error ?? ''), 'no half of a surrogate pair');
});
