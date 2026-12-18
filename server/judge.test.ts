// The orchestrator after a stop: a judge that hangs ends after the timeout and the task waits for the person with a
// note (it never stays in Working); Stop pressed while the judge decides wins over its decision. Runs against a fake
// sudo, a fake run-as wrapper and a fake Claude Code that speaks the SDK's stream-json (no root, no systemd, no Claude).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until as pollUntil } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-judge-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '2000';
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code. A turn answers with plain text and ends (the orchestrator then judges the stop). The judge
// (unit td-judge-…) does what the file judge-mode says: "hang" never answers, "slow" answers "continue" after 1.5 s.
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const judge = unit.startsWith('td-judge-');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
process.on('SIGTERM', () => { fs.appendFileSync(L + '/' + unit + '.events', 'sigterm\\n'); process.exit(143); });
const sid = 's-' + unit;
const result = (text) => ({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r-' + Math.random() });
let started = false;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user' && !started) {
    started = true;
    fs.appendFileSync(L + '/' + unit + '.events', (judge ? 'judge' : 'turn') + '\\n');
    if (!judge) fs.appendFileSync(L + '/' + unit + '.msgs', JSON.stringify(m.message?.content) + '\\n');
    out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + unit });
    if (!judge) {
      out({ ...m, session_id: sid, isReplay: true });
      out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'I looked at it.' }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a-' + Math.random() });
      out(result('I looked at it.'));
      return;
    }
    const mode = fs.readFileSync(L + '/judge-mode', 'utf8').trim();
    if (mode === 'card') setTimeout(() => out(result(JSON.stringify({ action: 'escalate', message: '', reason: 'Sam decides.', card: true }))), 200);
    if (mode === 'card') setTimeout(() => process.exit(0), 400);
    if (mode === 'bad-message') setTimeout(() => out(result(JSON.stringify({ action: 'continue', message: ['Go on'], reason: 'not done' }))), 200);
    if (mode === 'bad-message') setTimeout(() => process.exit(0), 400);
    if (mode === 'slow') setTimeout(() => out(result(JSON.stringify({ action: 'continue', message: 'Go on with the work.', reason: 'not done' }))), 1500);
  }
}).on('close', () => { if (!judge) process.exit(0); });
setInterval(() => {}, 1 << 30);
`,
);
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then
  echo "$1" >> "$L/stop"
  [ -f "$L/$1.pid" ] && kill -TERM "$(cat "$L/$1.pid")" 2>/dev/null
  exit 0
fi
user=$1 mode=$2 unit=$3; shift 3
n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
echo $$ > "$L/$unit.pid"
FAKE_UNIT=$unit FAKE_LOG=$L exec '${process.execPath}' '${fake}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));

const store = await import('./store.ts');
const { send, stop, isRunning, tick } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = (what: string, ok: () => boolean, ms = 10_000) =>
  pollUntil(what, ok, ms, {
    poll: 50,
    detail: () => {
      const dump = store.listTasks().map((t) => [t.id, t.status, t.pending, store.getEvents(t.id).map((e) => [e.kind, (e as { text?: string }).text, (e as { reason?: string }).reason])]);
      return `${JSON.stringify(dump)} ${fs.readdirSync(log)}`;
    },
  });
const judgeUnits = () => fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).map((f) => f.slice(0, -'.events'.length));
const stops = () => (fs.existsSync(path.join(log, 'stop')) ? fs.readFileSync(path.join(log, 'stop'), 'utf8').trim().split('\n') : []);
const newTask = () => store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
const turns = (taskId: string) => {
  const f = path.join(log, `${unitForTask(taskId)}.events`);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter((l) => l === 'turn').length : 0;
};

test('a judge that hangs ends after the timeout: the task waits for the person with a note, the judge is stopped', async () => {
  fs.writeFileSync(path.join(log, 'judge-mode'), 'hang');
  const before = new Set(judgeUnits());
  const task = newTask();
  const t0 = Date.now();
  void send(task.id, 'look at it', 'continue', 'person', undefined, { person: 'sam' });
  await until('the judge starts', () => judgeUnits().some((u) => !before.has(u)));
  const unit = judgeUnits().find((u) => !before.has(u))!;
  assert.equal(store.getTask(task.id)!.status, 'working', 'Working while the orchestrator decides');
  await until('the task waits for the person', () => store.getTask(task.id)!.status === 'input', 8000);
  assert.ok(Date.now() - t0 >= 2000, 'not before the timeout');
  const t = store.getTask(task.id)!;
  // The agent's text is its reply: it waits under Needs you with the note, no card from Dreamshift.
  assert.equal(t.pending, 'reply');
  assert.equal(isRunning(task.id), false);
  const note = store.getEvents(task.id).filter((e) => e.kind === 'orchestrator').at(-1);
  assert.ok(note && note.kind === 'orchestrator' && note.action === 'escalate' && /did not decide within 2 s/.test(note.reason ?? ''), JSON.stringify(note));
  assert.deepEqual(store.getEvents(task.id).filter((e) => e.kind === 'ask'), [], 'no question card from Dreamshift');
  await until('the judge unit is stopped', () => stops().includes(unit));
  assert.equal(turns(task.id), 1, 'no new turn started');
});

test('a judge that returns a non-string message escalates: the task waits for the person instead of staying in Working', async () => {
  fs.writeFileSync(path.join(log, 'judge-mode'), 'bad-message');
  const before = new Set(judgeUnits());
  const task = newTask();
  void send(task.id, 'look at it', 'continue', 'person', undefined, { person: 'sam' });
  await until('the judge starts', () => judgeUnits().some((u) => !before.has(u)));
  await until('the task waits for the person', () => store.getTask(task.id)!.status === 'input', 8000);
  const t = store.getTask(task.id)!;
  assert.equal(t.status, 'input');
  assert.equal(t.pending, 'reply');
  assert.equal(isRunning(task.id), false);
  const note = store.getEvents(task.id).filter((e) => e.kind === 'orchestrator').at(-1);
  assert.ok(note && note.kind === 'orchestrator' && note.action === 'escalate', JSON.stringify(note));
  assert.equal(turns(task.id), 1, 'no new turn started');
});

test('Stop while the orchestrator decides wins: no orchestrator turn, the task is stopped at once', async () => {
  fs.writeFileSync(path.join(log, 'judge-mode'), 'slow');
  const before = new Set(judgeUnits());
  const task = newTask();
  void send(task.id, 'look at it', 'continue', 'person', undefined, { person: 'sam' });
  await until('the judge starts', () => judgeUnits().some((u) => !before.has(u)));
  const unit = judgeUnits().find((u) => !before.has(u))!;
  assert.equal(isRunning(task.id), false, 'the turn is over, only the orchestrator thinks');
  const t0 = Date.now();
  stop(task.id);
  await until('the task is stopped', () => store.getTask(task.id)!.pending === 'stopped', 1500);
  assert.ok(Date.now() - t0 < 1500, 'before the judge would have answered');
  assert.equal(store.getTask(task.id)!.status, 'input');
  await until('the judge unit is stopped', () => stops().includes(unit));
  // Long enough for the slow judge's "continue" and the timeout: neither starts a turn or adds a note.
  await wait(2500);
  const t = store.getTask(task.id)!;
  assert.equal(t.status, 'input');
  assert.equal(t.pending, 'stopped');
  assert.equal(turns(task.id), 1, 'no orchestrator turn');
  assert.deepEqual(store.getEvents(task.id).filter((e) => e.kind === 'orchestrator'), [], 'no orchestrator note');
  assert.equal(store.getEvents(task.id).filter((e) => e.kind === 'activity' && e.act === 'stop' && e.text === 'Stopped').length, 1);
});

test('A plain reply that waits for a decision: the agent is sent back once to put it on a card, then the task waits', async () => {
  fs.writeFileSync(path.join(log, 'judge-mode'), 'card');
  const task = newTask();
  void send(task.id, 'ship it when CI is green', 'continue', 'person', undefined, { person: 'sam' });
  await until('two turns, then the task waits for the person', () => turns(task.id) === 2 && store.getTask(task.id)!.status === 'input' && !isRunning(task.id), 15_000);
  await wait(1500);
  assert.equal(turns(task.id), 2, 'sent back only once');
  const msgs = fs.readFileSync(path.join(log, `${unitForTask(task.id)}.msgs`), 'utf8');
  assert.equal(msgs.split('waits for Sam').length - 1, 1, 'one card nudge');
  const notes = store.getEvents(task.id).filter((e) => e.kind === 'orchestrator').map((e) => (e as { action: string }).action);
  assert.deepEqual(notes, ['continue', 'escalate']);
  assert.equal(store.getTask(task.id)!.pending, 'reply');
});

test('In the messenger chat a plain question is the message: no card nudge (it would send the question twice)', async () => {
  fs.writeFileSync(path.join(log, 'judge-mode'), 'card');
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', channel: 'whatsapp', createdBy: { kind: 'person', person: 'sam' } });
  void send(task.id, 'ship it when CI is green', 'continue', 'person', undefined, { person: 'sam' });
  await until('the task waits for the person', () => turns(task.id) === 1 && store.getTask(task.id)!.status === 'input' && !isRunning(task.id), 15_000);
  await wait(1500); // allow: negative check that no second turn (a card nudge) follows
  assert.equal(turns(task.id), 1, 'not sent back for a card');
  const notes = store.getEvents(task.id).filter((e) => e.kind === 'orchestrator').map((e) => (e as { action: string }).action);
  assert.deepEqual(notes, ['escalate']);
});

test('A plain answer to a question waits under Needs you at once, no orchestrator and no card', async () => {
  const before = new Set(judgeUnits());
  const task = newTask();
  void send(task.id, 'why does it fail?', 'continue', 'person', undefined, { person: 'sam' });
  await until('the task waits for the person', () => store.getTask(task.id)!.status === 'input' && !isRunning(task.id));
  assert.equal(store.getTask(task.id)!.pending, 'reply');
  assert.ok(!judgeUnits().some((u) => !before.has(u)), 'no judge');
  assert.deepEqual(store.getEvents(task.id).filter((e) => e.kind === 'ask' || e.kind === 'orchestrator'), []);
  const user = store.getEvents(task.id).find((e) => e.kind === 'user');
  assert.ok(user && user.kind === 'user' && user.text === 'why does it fail?');
});

test('A message written while a card is open closes the card, and the agent is told so (it must not point to it)', async () => {
  const task = newTask();
  const card = store.addEvent(task.id, { kind: 'ask', question: 'Click the Cloudflare box?', options: [{ label: 'Done', reply: 'Clicked it' }], links: [], commands: [] });
  store.updateTask(task.id, { status: 'input', pending: 'ask' });
  // The reply box answers the open card (web and iPhone send its id), also when it is about something else.
  void send(task.id, 'It shows a different page now, a login form.', 'continue', 'person', card.id, { person: 'sam' });
  const msgs = () => path.join(log, `${unitForTask(task.id)}.msgs`);
  await until('the turn ran', () => fs.existsSync(msgs()));
  await until('the task waits for the person', () => store.getTask(task.id)!.status === 'input' && !isRunning(task.id));
  const ev = store.getEvents(task.id).find((e) => e.id === card.id)!;
  assert.ok(ev.kind === 'ask' && ev.answered, 'the card is answered');
  const sent = fs.readFileSync(msgs(), 'utf8');
  assert.match(sent, /your card \\"Click the Cloudflare box\?\\" was open. The card is closed now and off the screen/);
  assert.match(sent, /put the card up again with ask_user/);
});

test('A side question while a choice card is open closes the card too; the agent decides whether to put it up again', async () => {
  const task = newTask();
  const card = store.addEvent(task.id, { kind: 'ask', question: 'Click the Cloudflare box?', options: [{ label: 'Done', reply: 'Clicked it' }], links: [], commands: [] });
  store.updateTask(task.id, { status: 'input', pending: 'ask' });
  void send(task.id, 'Are there other ways around Cloudflare?', 'continue', 'person', card.id, { person: 'sam' });
  const msgs = () => path.join(log, `${unitForTask(task.id)}.msgs`);
  await until('the turn ran', () => fs.existsSync(msgs()));
  await until('the task waits for the person', () => store.getTask(task.id)!.status === 'input' && !isRunning(task.id));
  const ev = store.getEvents(task.id).find((e) => e.id === card.id)!;
  assert.ok(ev.kind === 'ask' && ev.answered, 'the card is closed');
  const sent = fs.readFileSync(msgs(), 'utf8');
  assert.match(sent, /only if you still need the card's answer, put the card up again with ask_user/);
});

test('A workflow goes on while a card waits: the run sees the card, never answers it, and the task stays under Needs you', async () => {
  const task = newTask();
  const card = store.addEvent(task.id, { kind: 'ask', question: 'Send the reply to Ferdinand?', options: [{ label: 'Send' }], links: [], commands: [] });
  store.updateTask(task.id, { status: 'input', pending: 'ask', workflow: { jobs: [{ id: 'j', cron: '*/5 * * * *', prompt: 'Inbox watch run: check the mailboxes.', nextRunAt: Date.now() - 1000 }] } });
  tick();
  const msgs = path.join(log, `${unitForTask(task.id)}.msgs`);
  await until('the scheduled run ran', () => fs.existsSync(msgs));
  assert.equal(store.getTask(task.id)!.pending, 'ask', 'still under Needs you while the run works');
  await until('the run is over', () => !isRunning(task.id) && !store.getTask(task.id)!.busy);
  const t = store.getTask(task.id)!;
  assert.equal(t.status, 'input');
  assert.equal(t.pending, 'ask', 'the card still waits');
  const ev = store.getEvents(task.id).find((e) => e.id === card.id)!;
  assert.ok(ev.kind === 'ask' && !ev.answered, 'a run never answers the card');
  const sent = fs.readFileSync(msgs, 'utf8');
  assert.match(sent, /Inbox watch run/);
  assert.match(sent, /still open for Sam, the card stays[\s\S]*Send the reply to Ferdinand\?/);
  assert.ok(t.workflow!.jobs[0].nextRunAt > Date.now(), 'the next run is planned');
});

