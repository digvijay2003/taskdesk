// A card is answered while a fresh scheduled run works: the answer waits for the run and reaches the session that
// asked, never the run's. Fake Claude Code (stream-json), no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-answerrun-'));
const log = path.join(dir, 'log.jsonl');
const hold = path.join(dir, 'hold');
for (const d of ['data', 'home', 'work']) fs.mkdirSync(path.join(dir, d));
Object.assign(process.env, { TASKDESK_DATA: path.join(dir, 'data'), HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'home'), TASKDESK_ACCOUNT_USAGE: 'off', TASKDESK_REPORT_URL: 'off', TASKDESK_JUDGE_TIMEOUT_MS: '1500' });
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(fake, `
import fs from 'node:fs';
import readline from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const resume = process.argv.find((a) => a.startsWith('--resume='));
const sid = resume ? resume.slice(9) : 'new-' + process.pid;
let first = true;
readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request') return out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  if (m.type !== 'user') return;
  const text = typeof m.message.content === 'string' ? m.message.content : m.message.content.map((c) => c.text || '').join('');
  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ sid, text }) + '\\n');
  const opening = first;
  first = false;
  if (opening) out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i' + process.pid });
  out({ ...m, session_id: sid, isReplay: true });
  if (!opening) return;
  // allow: the fake holds the run open until the test lets go
  while (text.includes('ROUTINE') && fs.existsSync(${JSON.stringify(hold)})) await new Promise((r) => setTimeout(r, 50));
  if (text.includes('ROUTINE')) out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'Failed: the inbox is down.' }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a' + process.pid });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r' + process.pid });
  setTimeout(() => process.exit(0), 100);
});
setInterval(() => {}, 1 << 30);
`);
process.env.TASKDESK_CLAUDE = fake;

const store = await import('./store.ts');
const { runJobNow, send } = await import('./runner.ts');
const { until } = await import('./testuntil.ts');

const seen = (): { sid: string; text: string }[] => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
const answers = () => seen().filter((x) => x.text.includes('answered your card'));

test('a card answered while a fresh run works waits and reaches the chat, not the run', async () => {
  const t = store.createTask({ prompt: 'Look after my invoices', cwd: path.join(dir, 'work'), model: 'opus' });
  store.updateTask(t.id, {
    sessionId: 'main-session',
    sessionProvider: 'claude',
    status: 'input',
    pending: 'ask',
    workflow: { jobs: [{ id: 'j1', title: 'Inbox watch', cron: '0 * * * *', prompt: 'ROUTINE: check the inbox', fresh: true, nextRunAt: Date.now() + 3_600_000 }] },
  });
  const card = store.addEvent(t.id, { kind: 'ask', question: 'Send the invoice to ACME now?', options: [{ label: 'Yes, send it' }], links: [], commands: [] });

  fs.writeFileSync(hold, '');
  assert.equal(runJobNow(t.id, 'j1'), null);
  await until('the run starts', () => seen().some((x) => x.text.includes('ROUTINE')), 20_000);
  await until('the run has its session', () => !!store.getTask(t.id)!.freshRun?.sessionId, 20_000);
  const runSession = store.getTask(t.id)!.freshRun!.sessionId!;
  store.addEvent(t.id, { kind: 'ask', question: 'Try the backup login?', options: [{ label: 'Yes' }], links: [], commands: [], freshSession: runSession });
  await send(t.id, 'Yes, send it', 'continue', 'person', card.id);
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'user' && e.queued), 'the answer waits');
  fs.rmSync(hold);
  await until('the answer arrives', () => answers().length, 20_000);
  assert.deepEqual(answers().map((x) => x.sid), ['main-session']);
  await until('the turn ends', () => !store.getTask(t.id)!.busy, 20_000);
  const job = store.getTask(t.id)!.workflow!.jobs[0];
  assert.deepEqual([job.failures, job.last?.end], [1, 'failed'], 'the run still counts for its job');
  assert.deepEqual(store.getTask(t.id)!.freshCards?.map((c) => c.sessionId), [runSession], 'its own card is still answered in its session');
});
