// A stop of the service (server mode, SIGTERM → drain): each session ends after its current tool call, not in the
// middle of it; one whose tool call runs past the limit is cut off; the tasks stay busy and resume after the start;
// a message sent meanwhile waits for the start. Runs against a fake sudo, a fake run-as wrapper and a fake Claude Code
// that speaks the SDK's stream-json (no root, no systemd, no Claude).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-drain-'));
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
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code: answers the SDK's initialize, then on the first message starts one Bash call (tool_use) and
// gives its result only when the file <unit>.release exists. After the result it "thinks" (waits) forever.
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
process.on('SIGTERM', () => { fs.appendFileSync(L + '/' + unit + '.events', 'sigterm\\n'); process.exit(143); });
let started = false;
const msg = (role, content) => ({ type: role, message: { id: 'm-' + Math.random(), type: 'message', role, model: 'x', content, stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: 's-' + unit, uuid: 'u-' + Math.random() });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user' && !started) {
    started = true;
    out({ type: 'system', subtype: 'init', session_id: 's-' + unit, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + unit });
    out(msg('assistant', [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'make test' } }]));
    fs.appendFileSync(L + '/' + unit + '.events', 'tool-start\\n');
    const t = setInterval(() => {
      if (!fs.existsSync(L + '/' + unit + '.release')) return;
      clearInterval(t);
      out(msg('user', [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }]));
      fs.appendFileSync(L + '/' + unit + '.events', 'tool-done\\n');
    }, 50);
  }
});
setInterval(() => {}, 1 << 30);
`,
);
// The wrapper: start runs the fake Claude Code (pid in <unit>.pid), stop sends it SIGTERM and logs the unit.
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
const { send, drain, recover, trackTools, isRunning } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const events = (unit: string) => (fs.existsSync(path.join(log, `${unit}.events`)) ? fs.readFileSync(path.join(log, `${unit}.events`), 'utf8').trim().split('\n') : []);
const stops = () => (fs.existsSync(path.join(log, 'stop')) ? fs.readFileSync(path.join(log, 'stop'), 'utf8').trim().split('\n') : []);
const newTask = () => store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });

test('trackTools: a tool_use opens a call, its tool_result closes it; subagent calls do not count', () => {
  const open = new Set<string>();
  const m = (type: string, content: unknown[], parent: string | null = null) => ({ type, message: { content }, parent_tool_use_id: parent }) as never;
  trackTools(open, m('assistant', [{ type: 'text', text: 'x' }, { type: 'tool_use', id: 'a' }, { type: 'tool_use', id: 'b' }]));
  trackTools(open, m('assistant', [{ type: 'tool_use', id: 'sub' }], 'b'));
  assert.deepEqual([...open], ['a', 'b']);
  trackTools(open, m('user', [{ type: 'tool_result', tool_use_id: 'a' }]));
  trackTools(open, m('user', [{ type: 'tool_result', tool_use_id: 'b' }]));
  assert.equal(open.size, 0);
});

test('drain: ends sessions after their tool call, cuts off one past the limit, keeps the tasks busy, queues new messages', async () => {
  const a = newTask();
  const b = newTask();
  const idle = newTask();
  const ua = unitForTask(a.id);
  const ub = unitForTask(b.id);
  void send(a.id, 'build it', 'continue', 'person', undefined, { person: 'sam' });
  void send(b.id, 'test it', 'continue', 'person', undefined, { person: 'sam' });
  await until('both tool calls run', () => events(ua).includes('tool-start') && events(ub).includes('tool-start'));
  await wait(200);

  // A follow-up whose turn is still preparing when the drain starts: its message has not reached the engine yet.
  const prep = newTask();
  store.updateTask(prep.id, { sessionId: 's-prep' });
  const preparing = new Promise<void>((resolve) => {
    const off = store.onChange(() => {
      if (!store.getTask(prep.id)?.account) return;
      off();
      resolve();
    });
  });
  void send(prep.id, 'deploy it', 'continue', 'person', undefined, { person: 'sam' });
  await preparing;

  let done: { parked: number; forced: number; detached: number } | null = null;
  const drained = drain(3000).then((r) => (done = r));
  assert.deepEqual(store.getTask(prep.id)!.queue.map((q) => q.text), ['deploy it'], 'message waiting in preparation is kept for after the restart');
  await wait(800);
  assert.equal(done, null, 'drain waits while the tool calls run');
  assert.deepEqual(stops(), [], 'no session ended in the middle of its tool call');

  // A message for a task without a session while the service stops: it waits for the start.
  await send(idle.id, 'later please', 'continue', 'person', undefined, { person: 'sam' });
  assert.ok(!fs.existsSync(path.join(log, `${unitForTask(idle.id)}.pid`)), 'no new session starts');
  // With its chat row, so the turn after the start marks it queued and then read.
  const later = store.getEvents(idle.id).findLast((e) => e.kind === 'user')!;
  assert.deepEqual(store.getTask(idle.id)!.queue, [{ text: 'later please', mode: 'continue', evIds: [later.id] }]);
  assert.equal(store.getTask(idle.id)!.busy, true);

  // An option click on a question card while the service stops: the card is answered now (it does not stay open
  // under the message), the message waits for the start, and the task leaves Needs input.
  const asked = newTask();
  const card = store.addEvent(asked.id, { kind: 'ask', question: 'Submit?', options: [{ label: 'Yes' }], links: [], commands: [] });
  store.updateTask(asked.id, { status: 'input', pending: 'ask' });
  await send(asked.id, 'Yes', 'continue', 'person', card.id, { person: 'sam' });
  assert.equal((store.getEvents(asked.id).find((e) => e.id === card.id) as { answered?: boolean }).answered, true);
  assert.equal(store.getTask(asked.id)!.queue[0]?.text.startsWith('Yes'), true);
  assert.equal(store.getTask(asked.id)!.status, 'working');
  assert.equal(store.getTask(asked.id)!.pending, null);

  // A's tool call ends: its session ends right after the result, B's still runs.
  fs.writeFileSync(path.join(log, `${ua}.release`), '');
  await until('A ends', () => stops().includes(ua) && events(ua).includes('sigterm'));
  assert.deepEqual(events(ua), ['tool-start', 'tool-done', 'sigterm'], 'A ended after its tool result');
  assert.ok(!stops().includes(ub));

  await drained;
  assert.deepEqual(done, { parked: 2, forced: 1, detached: 0 });
  await until('B ends', () => events(ub).includes('sigterm'));
  assert.deepEqual(events(ub), ['tool-start', 'sigterm'], 'B was cut off at the limit');
  await until('runs gone', () => !isRunning(a.id) && !isRunning(b.id));
  for (const t of [a, b]) {
    const task = store.getTask(t.id)!;
    assert.equal(task.busy, true, 'busy: recover() resumes it');
    assert.equal(task.status, 'working');
    assert.ok(!store.getEvents(t.id).some((e) => e.kind === 'status' && e.text === 'Stopped.'), 'not shown as stopped by the person');
  }

  // After the start: a unit left over is stopped before the task goes on (here the queue only fills again, the drain
  // flag of this process is still set).
  // Cut off between two turns (the orchestrator was deciding, or the placement of the person's next message ran):
  // no turn and no state in memory. The stop waits for the person; an unread message of theirs goes to the agent.
  const judged = newTask();
  store.updateTask(judged.id, { sessionId: 's-judged', status: 'working', busy: false, pending: null });
  store.addEvent(judged.id, { kind: 'assistant', text: 'All done.' });
  const placed = newTask();
  store.updateTask(placed.id, { sessionId: 's-placed', status: 'working', busy: false, pending: null });
  store.addEvent(placed.id, { kind: 'assistant', text: 'Done.' });
  store.addEvent(placed.id, { kind: 'user', text: 'one more thing', by: 'person', mode: 'continue' });

  const before = stops().length;
  recover();
  assert.equal(store.getTask(judged.id)!.status, 'input', 'a stop the orchestrator never decided waits for the person');
  assert.equal(store.getTask(judged.id)!.pending, 'reply');
  await until('the unread message goes to the agent', () => store.getTask(placed.id)!.queue.some((q) => q.text.includes('one more thing')));
  await until('stale units stopped', () => stops().slice(before).filter((u) => [ua, ub, unitForTask(idle.id), unitForTask(asked.id)].includes(u)).length === 4);
  await until('resumed (queued again)', () => store.getTask(idle.id)!.queue.some((q) => q.text.includes('later please')));
  await until('answered task resumed', () => store.getTask(asked.id)!.queue.some((q) => q.text.includes('Yes')));
  assert.equal(store.getTask(asked.id)!.pending === 'ask', false, 'an answered card does not keep the task under Needs input');
});
