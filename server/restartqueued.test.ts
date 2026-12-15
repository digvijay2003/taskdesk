// A restart on a computer (not server mode, #3719): the service ends together with its sessions (no drain,
// server/index.ts), so a message Claude Code still held in its queue (the row shows "Queued") never reached the agent.
// After the start, recover() hands it to the resumed turn before the restart's note, once. The state is the one the
// old service left on disk: the task busy in its session, the message's row queued. Claude Code is a fake that logs
// what the agent reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-restartqueued-'));
const data = path.join(dir, 'data');
const work = path.join(dir, 'work');
const log = path.join(dir, 'read.log');
for (const d of [data, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TMPDIR = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'claude');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '500';
// A computer, also when the tests run with TASKDESK_MODE=server.
delete process.env.TASKDESK_MODE;
delete process.env.TASKDESK_SOCKET;
delete process.env.TASKDESK_ADMIN_SOCKET;

// Fake Claude Code: each message it reads goes to the log (one JSON string a line) and gets "ok"; the orchestrator's
// judge after the turn is not logged.
fs.writeFileSync(
  path.join(dir, 'fake-claude.mjs'),
  `import fs from 'node:fs';
import readline from 'node:readline';
const sid = 'session-1', out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let inited = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request?.subtype === 'initialize' ? { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } : {} } });
  if (m.type !== 'user') return;
  if (!inited) { inited = true; out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + Math.random() }); }
  out({ type: 'user', message: m.message, session_id: sid, parent_tool_use_id: null, uuid: m.uuid, isReplay: true });
  const text = typeof m.message.content === 'string' ? m.message.content : JSON.stringify(m.message.content);
  if (!text.includes('Reply with the JSON object only')) fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(text) + '\\n');
  out({ type: 'assistant', message: { id: 'm-' + Math.random(), type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'u-' + Math.random() });
  out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: 'ok', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
});
process.stdin.on('end', () => process.exit(0));
`,
);
fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\nexec '${process.execPath}' '${path.join(dir, 'fake-claude.mjs')}' "$@"\n`, { mode: 0o755 });
const reads = (): string[] => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as string) : []);

test('restart on a computer: a message Claude Code held in its queue reaches the agent after the start (#3719)', async () => {
  const store = await import('./store.ts');
  const { isRunning, recover } = await import('./runner.ts');
  // After the imports: the service's own exit handlers (the usage log) write into the data folder first.
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  const t = store.createTask({ prompt: 'Run the tests', cwd: work, model: 'opus' });
  // The person's messages while the agent ran its long step: pushed into the session, so their rows show "Queued".
  const row = (text: string, extra: { hidden?: 'cancelled' } = {}) => store.addEvent(t.id, { kind: 'user', text, by: 'person', mode: 'continue', uuid: randomUUID(), queued: true, ...extra });
  const lost = row('Also: do not touch the production database');
  row('Never mind', { hidden: 'cancelled' });
  // One a failed turn left in Task.unread: the next turn reads it anyway, and only once.
  const kept = row('And keep the old API');
  store.updateTask(t.id, { status: 'working', busy: true, sessionId: 'session-1', unread: [{ text: 'And keep the old API', evIds: [kept.id] }] });

  recover();
  await until('the resumed turn read its message', () => reads().length > 0);
  await until('the resumed turn ended', () => !isRunning(t.id) && store.getTask(t.id)?.status !== 'working', 20_000);

  const [first, ...rest] = reads();
  assert.deepEqual(rest, []);
  assert.ok(first.includes('Also: do not touch the production database'), `the agent read: ${first}`);
  assert.ok(first.indexOf('Also: do not touch') < first.indexOf('The Taskdesk service restarted'), `the message comes before the restart's note: ${first}`);
  assert.equal(first.split('And keep the old API').length, 2, `a message in Task.unread is read once: ${first}`);
  assert.ok(!first.includes('Never mind'), 'a cancelled message stays out');
  const ev = store.getEvents(t.id).find((e) => e.id === lost.id) as { queued?: boolean };
  assert.equal(ev.queued, false, 'its row is no longer "Queued"');
  assert.deepEqual(store.getTask(t.id)?.unread ?? [], []);
});
