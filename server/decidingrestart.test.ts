// A restart while the orchestrator decides whether it answers a new question card itself (ask_user puts the card up
// with `deciding: true`, its decision clears it). The service ends in the middle (an update restart, a quit of the app, a
// crash), so the decision never ends. After the restart the card goes to the person (recover, `openUndecided` in
// runner.ts): every app shows it, the chat waits on it, and like any new card it replaces the earlier open one. The
// resumed agent is told it is still open, so it waits for the person's answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-deciding-restart-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.on('exit', () => {
  // The hanging judge of the first service (its process outlives the service in this test).
  for (const f of fs.existsSync(log) ? fs.readdirSync(log) : []) {
    if (!f.endsWith('.pid')) continue;
    try {
      process.kill(Number(fs.readFileSync(path.join(log, f), 'utf8')), 'SIGKILL');
    } catch {}
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code: a judge unit (td-judge-*) hangs ("hang") or escalates; a turn unit logs the message it reads and
// ends with a plain text that waits for the card.
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const judge = unit.startsWith('td-judge-');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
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
    out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + unit });
    if (!judge) {
      fs.appendFileSync(L + '/' + unit + '.msgs', JSON.stringify(m.message?.content) + '\\n');
      out({ ...m, session_id: sid, isReplay: true });
      const reply = 'The question about the region is on the card. I wait for your answer there.';
      out({ type: 'assistant', message: { id: 'm-1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: reply }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a-' + Math.random() });
      out(result(reply));
      return;
    }
    const mode = fs.readFileSync(L + '/judge-mode', 'utf8').trim();
    if (mode === 'escalate') {
      setTimeout(() => out(result(JSON.stringify({ action: 'escalate', message: '', reason: 'Sam decides the region.' }))), 50);
      setTimeout(() => process.exit(0), 150);
    }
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

// A computer (one person: Claude Code runs as the service's user) or a server with people (the run-as wrapper).
const server = process.env.TASKDESK_MODE === 'server';
// The computer's Claude Code: the orchestrator's one-shot keeps no session, the turn does.
fs.writeFileSync(
  path.join(dir, 'claude'),
  `#!/bin/bash
L='${log}'
case " $* " in *" --no-session-persistence "*) unit=td-judge-$$ ;; *) unit=turn ;; esac
echo $$ > "$L/$unit.pid"
FAKE_UNIT=$unit FAKE_LOG=$L exec '${process.execPath}' '${fake}'
`,
  { mode: 0o755 },
);
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
if (server) fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Sam' }));

const env: Record<string, string | undefined> = {
  ...process.env,
  TASKDESK_DATA: data,
  HOME: dir,
  TASKDESK_PEOPLE_HOME: log,
  TASKDESK_MODE: server ? 'server' : '',
  TASKDESK_MOBILE: '0',
  TASKDESK_ACCOUNT_USAGE: 'off',
  TASKDESK_ACCOUNT_TEST_TOKEN: 'tok-test-123',
  TASKDESK_ACCOUNT_TEST_EMAIL: 'team@example.com',
  TASKDESK_ACCOUNT_TEST_SHARED: '*',
  TASKDESK_JUDGE_TIMEOUT_MS: '60000',
  TASKDESK_RUNAS_SUDO: path.join(dir, 'sudo'),
  TASKDESK_RUNAS_WRAPPER: path.join(dir, 'taskdesk-as'),
  TASKDESK_CLAUDE: path.join(dir, server ? 'taskdesk-as' : 'claude'),
};
delete env.TASKDESK_SOCKET;
delete env.TASKDESK_ADMIN_SOCKET;

function runChild(code: string) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd(), env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 25_000 });
  assert.equal(r.status, 0, `child failed (status=${r.status}, signal=${r.signal}):\nSTDOUT:\n${r.stdout}\nSTDERR:\n${r.stderr}`);
  return r.stdout.trim().split('\n').at(-1) ?? '';
}

test('a card the orchestrator was deciding on when the service ended goes to the person after the restart', () => {
  // Service 1: the agent's turn puts up a card the orchestrator gives to Sam (its judge escalates), then a second one;
  // the orchestrator thinks about that one (its judge hangs here) and the service ends meanwhile.
  const ids = runChild(`
    import fs from 'node:fs';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { taskdeskTools } from './server/tools.ts';
    const L = ${JSON.stringify(log)};
    const task = store.createTask({ prompt: 'Deploy the app', cwd: ${JSON.stringify(work)}, model: 'opus', ...(${server} ? { owner: 'sam', createdBy: { kind: 'person', person: 'sam' } } : {}) });
    store.updateTask(task.id, { status: 'working', busy: true, pending: null, sessionId: 's-before' });
    const outcome = { ask: null, done: null };
    const ask = taskdeskTools(task.id, () => outcome).find((t) => t.name === 'ask_user');
    fs.writeFileSync(L + '/judge-mode', 'escalate');
    const said = await ask.handler({ question: 'Which database should the app use?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] });
    const first = store.getEvents(task.id).find((e) => e.kind === 'ask');
    if (!first || first.deciding || first.answered) throw new Error('expected the first card open for Sam: ' + JSON.stringify(first) + ' ' + JSON.stringify(said));
    store.updateTask(task.id, { status: 'working', busy: true, pending: null });
    fs.writeFileSync(L + '/judge-mode', 'hang');
    const judges = () => fs.readdirSync(L).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;
    void ask.handler({ question: 'Which region should I deploy to?', options: [{ label: 'eu-west' }, { label: 'us-east' }] });
    await until('the orchestrator looks at the second card', () => judges() === 2, 8000);
    const card = store.getEvents(task.id).find((e) => e.kind === 'ask' && e.id !== first.id);
    if (!card || card.deciding !== true) throw new Error('expected the card with deciding: ' + JSON.stringify(card));
    store.flushTasks();
    console.log(JSON.stringify({ task: task.id, first: first.id, card: card.id }));
    process.exit(0);
  `);
  const { task, first, card } = JSON.parse(ids) as { task: string; first: string; card: string };

  // Service 2: recover() resumes the turn; the agent waits for the card it is told about.
  fs.writeFileSync(path.join(log, 'judge-mode'), 'escalate');
  const got = runChild(`
    import fs from 'node:fs';
    import path from 'node:path';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { recover, isRunning } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';
    import { askIsOpen } from './web/dock.ts';
    const L = ${JSON.stringify(log)};
    const taskId = ${JSON.stringify(task)};
    const msgs = () => { const f = path.join(L, (${server} ? unitForTask(taskId) : 'turn') + '.msgs'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; };
    recover();
    await until('the resumed turn ran and settled', () => msgs() && store.getTask(taskId)?.status === 'input' && !isRunning(taskId), 15_000);
    const t = store.getTask(taskId);
    const ev = store.getEvents(taskId).find((e) => e.id === ${JSON.stringify(card)});
    const old = store.getEvents(taskId).find((e) => e.id === ${JSON.stringify(first)});
    const note = JSON.parse(msgs().trim().split('\\n')[0]);
    console.log(JSON.stringify({ toldOpen: /still open[^\\n]*\\n- Which region should I deploy to\\?/.test(note), toldFirst: note.includes('Which database'), pending: t.pending, asking: !!t.asking, hasOpenCard: store.hasOpenCard(taskId), dockShows: askIsOpen(ev), deciding: ev.deciding ?? false, answered: !!ev.answered, firstClosed: old.closed ?? null }));
    process.exit(0);
  `);
  const r = JSON.parse(got) as { toldOpen: boolean; toldFirst: boolean; pending: string; asking: boolean; hasOpenCard: boolean; dockShows: boolean; deciding: boolean; answered: boolean; firstClosed: string | null };
  // The card the agent waits on must be one Sam can answer: not still "with the orchestrator".
  assert.equal(r.deciding, false, `the card still says the orchestrator decides, after its orchestrator ended with the old service: ${got}`);
  assert.equal(r.dockShows, true, `the app's dock does not show the card: ${got}`);
  assert.equal(r.answered, false, `the card is open: ${got}`);
  assert.equal(r.hasOpenCard, true, `Sam has no open card to answer: ${got}`);
  assert.equal(r.asking, true, `the chat is not marked as waiting on Sam's card: ${got}`);
  assert.equal(r.pending, 'ask', `the chat waits on the card: ${got}`);
  // Only one card is open at a time: the new card replaced the earlier one, as when the orchestrator gives it to Sam.
  assert.equal(r.firstClosed, 'Replaced by a newer card.', `the earlier card is still open next to the new one: ${got}`);
  assert.equal(r.toldFirst, false, `the agent is still told the replaced card is open: ${got}`);
  assert.equal(r.toldOpen, true, `the resumed agent is told the card still waits for Sam: ${got}`);
});
