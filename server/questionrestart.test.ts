// A question turn that a restart of the service cut off (#4655): a "question only" message (mode wait) or a
// question on a card option (Explain). The turn lives in memory (runner.ts Run.before/asked); the task keeps it in
// Task.questionTurn, so resumeAfterRestart resumes it as a question turn: after the answer no orchestrator decides
// (here it would answer the agent's own question "Shall I delete it?" with "Yes, delete it."), the chat stays
// "question only" and a card stays open for the person.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-waitrestart-'));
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
const turnMode = () => fs.readFileSync(L + '/turn-mode', 'utf8').trim();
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
      // "hang": the agent is still at work when the service ends.
      if (turnMode() === 'hang') return;
      const replies = {
        answer: 'The old database is 40 GB. Shall I delete it now?',
        'card-answer': 'Option B keeps a copy of the old data for 30 days; option A deletes it at once.',
        'card-answer-ask': 'Option B keeps a copy of the old data for 30 days; option A deletes it at once. Shall I go ahead with B?',
      };
      const reply = replies[turnMode()];
      out({ type: 'assistant', message: { id: 'm-1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: reply }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a-' + Math.random() });
      out(result(reply));
      return;
    }
    const mode = fs.readFileSync(L + '/judge-mode', 'utf8').trim();
    // continue-once: the orchestrator answers the agent's question once, then leaves it to the person.
    const once = L + '/judge-continued';
    const decision = mode === 'continue-once' && !fs.existsSync(once)
      ? (fs.writeFileSync(once, '1'), { action: 'continue', message: fs.existsSync(L + '/judge-message') ? fs.readFileSync(L + '/judge-message', 'utf8').trim() : 'Yes, delete it.', reason: 'The agent asked whether to go on.' })
      : { action: 'escalate', message: '', reason: 'Sam decides.' };
    if (mode !== 'hang') {
      setTimeout(() => out(result(JSON.stringify(decision))), 50);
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

test('a "question only" message whose turn a restart cut off stays question only: no orchestrator after the answer', () => {
  fs.writeFileSync(path.join(log, 'judge-mode'), 'hang');
  fs.writeFileSync(path.join(log, 'turn-mode'), 'hang');
  // Service 1: Sam asks a question only (mode wait) on a chat whose agent is between turns; the agent works on the
  // answer when the service ends.
  const task = runChild(`
    import fs from 'node:fs';
    import path from 'node:path';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';
    const L = ${JSON.stringify(log)};
    const t = store.createTask({ prompt: 'Clean up the old database', cwd: ${JSON.stringify(work)}, model: 'opus', ...(${server} ? { owner: 'sam', createdBy: { kind: 'person', person: 'sam' } } : {}) });
    store.updateTask(t.id, { status: 'input', busy: false, pending: 'reply', sessionId: 's-before' });
    void send(t.id, 'How big is the old database?', 'wait', 'person', undefined, { person: ${server} ? 'sam' : null });
    const msgs = path.join(L, (${server} ? unitForTask(t.id) : 'turn') + '.msgs');
    await until('the agent works on the answer', () => fs.existsSync(msgs) && store.getTask(t.id)?.busy === true, 8000);
    if (store.getTask(t.id).lastMode !== 'wait') throw new Error('expected a question-only turn: ' + JSON.stringify(store.getTask(t.id)));
    store.flushTasks();
    console.log(t.id);
    process.exit(0);
  `);

  // Service 2: recover() resumes the cut-off turn; the agent answers and asks whether to go on.
  fs.writeFileSync(path.join(log, 'judge-mode'), 'continue-once');
  fs.writeFileSync(path.join(log, 'turn-mode'), 'answer');
  const judgesBefore = fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;
  const got = runChild(`
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { recover, isRunning } from './server/runner.ts';
    const taskId = ${JSON.stringify(task)};
    recover();
    await until('the resumed turn answered and the chat settled', () => store.getEvents(taskId).some((e) => e.kind === 'assistant') && store.getTask(taskId)?.status === 'input' && !isRunning(taskId), 15_000);
    // allow: negative check that no orchestrator turn follows the answer
    await new Promise((r) => setTimeout(r, 800));
    await until('settled', () => store.getTask(taskId)?.status === 'input' && !isRunning(taskId), 15_000);
    const evs = store.getEvents(taskId);
    console.log(JSON.stringify({
      lastMode: store.getTask(taskId).lastMode,
      resumeMode: evs.filter((e) => e.kind === 'user' && e.by === 'system').map((e) => e.mode),
      orchestrator: evs.filter((e) => e.kind === 'user' && e.by === 'orchestrator').map((e) => e.text),
      answers: evs.filter((e) => e.kind === 'assistant').length,
    }));
    process.exit(0);
  `);
  const judges = fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length - judgesBefore;
  const r = JSON.parse(got) as { lastMode: string; resumeMode: string[]; orchestrator: string[]; answers: number };
  assert.deepEqual(r.orchestrator, [], `after Sam's question only, the orchestrator sent the agent on: ${got}, judges after the restart: ${judges}`);
  assert.equal(judges, 0, `the orchestrator decided after an answer to a question only: ${got}`);
  assert.equal(r.lastMode, 'wait', `the chat is no longer "question only" after the restart: ${got}`);
});

// The same through a card (the way the web app reaches "question only" today): an ask_user card waits with options A
// and B; Sam asks about option B with the card's "?" ("Ask about this option before you decide. Nothing is picked",
// Chat.tsx ⌥1-9). The route (routes/tasks.ts action 'explain') stores the question on the card (askOnCard) and sends
// it in mode wait with `explain` and `cardQ`. The service ends while the agent answers. After recover() the agent
// answers (`reply`: a plain answer, or one that ends with a question of its own). Per the tooltip nothing is picked,
// the card stays open for Sam and no orchestrator decides after the answer.
function cardCase(reply: 'card-answer' | 'card-answer-ask') {
  for (const f of ['judge-continued', 'turn.msgs']) fs.rmSync(path.join(log, f), { force: true });
  fs.writeFileSync(path.join(log, 'judge-mode'), 'escalate');
  fs.writeFileSync(path.join(log, 'turn-mode'), 'hang');
  fs.writeFileSync(path.join(log, 'judge-message'), 'Go ahead with option B.');
  try {
    // Service 1: the agent's turn puts up the card (the real ask_user tool; the orchestrator leaves it to Sam) and
    // ends; Sam asks about option B; the agent works on the answer when the service ends.
    const one = JSON.parse(
      runChild(`
      import fs from 'node:fs';
      import path from 'node:path';
      import { until } from './server/testuntil.ts';
      import * as store from './server/store.ts';
      import { send } from './server/runner.ts';
      import { unitForTask } from './server/runas.ts';
      import { taskdeskTools } from './server/tools.ts';
      import { askOnCard } from './server/cardqaflow.ts';
      import { currentPerson, userName } from './server/settings.ts';
      const L = ${JSON.stringify(log)};
      const t = store.createTask({ prompt: 'Clean up the old database', cwd: ${JSON.stringify(work)}, model: 'opus', ...(${server} ? { owner: 'sam', createdBy: { kind: 'person', person: 'sam' } } : {}) });
      store.updateTask(t.id, { status: 'working', busy: true, sessionId: 's-before', lastMode: 'continue' });
      const outcome = { ask: null, done: null };
      const ask = taskdeskTools(t.id, () => outcome).find((x) => x.name === 'ask_user');
      await ask.handler({ question: 'How should I clean up the old database?', options: [{ label: 'A: delete it now' }, { label: 'B: archive it first' }] });
      // The turn that put the card up ended.
      store.updateTask(t.id, { busy: false });
      store.syncAsking(t.id);
      const card = store.getEvents(t.id).find((e) => e.kind === 'ask');
      if (!store.hasOpenCard(t.id)) throw new Error('expected an open card: ' + JSON.stringify(card));
      // Sam's "?" under option B: the route's own calls (routes/tasks.ts, action 'explain').
      const person = ${server} ? 'sam' : undefined;
      const asked = askOnCard(t.id, { cardId: card.id, index: 1 }, undefined, userName(person ?? currentPerson()), person);
      void send(t.id, asked.chat, 'wait', 'person', undefined, { person: ${server} ? 'sam' : null, explain: asked.note, cardQ: asked.ref });
      const msgs = path.join(L, (${server} ? unitForTask(t.id) : 'turn') + '.msgs');
      await until('the agent works on the answer', () => fs.existsSync(msgs) && store.getTask(t.id)?.busy === true, 8000);
      const now = store.getTask(t.id);
      store.flushTasks();
      console.log(JSON.stringify({ id: t.id, card: card.id, question: asked.chat, before: { status: now.status, pending: now.pending, lastMode: now.lastMode ?? null, asking: !!now.asking } }));
      process.exit(0);
    `),
    ) as { id: string; card: string; question: string; before: Record<string, unknown> };

    // Service 2: recover() resumes the cut-off turn; the agent answers Sam's question.
    fs.writeFileSync(path.join(log, 'judge-mode'), 'continue-once');
    fs.writeFileSync(path.join(log, 'turn-mode'), reply);
    const judgesBefore = fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;
    const got = runChild(`
      import fs from 'node:fs';
      import path from 'node:path';
      import { until } from './server/testuntil.ts';
      import * as store from './server/store.ts';
      import { recover, isRunning } from './server/runner.ts';
      import { unitForTask } from './server/runas.ts';
      import { askIsOpen } from './web/dock.ts';
      const L = ${JSON.stringify(log)};
      const taskId = ${JSON.stringify(one.id)};
      const settled = () => store.getTask(taskId)?.status === 'input' && !isRunning(taskId) && !store.getTask(taskId)?.judgingStop;
      recover();
      await until('the resumed turn answered and the chat settled', () => store.getEvents(taskId).some((e) => e.kind === 'assistant') && settled(), 15_000);
      // allow: negative check that no orchestrator turn follows the answer
      await new Promise((r) => setTimeout(r, 800));
      await until('settled', settled, 15_000);
      const t = store.getTask(taskId);
      const evs = store.getEvents(taskId);
      const ev = evs.find((e) => e.id === ${JSON.stringify(one.card)});
      const after = evs.slice(evs.findIndex((e) => e.kind === 'user' && e.cardQ) + 1);
      const f = path.join(L, (${server} ? unitForTask(taskId) : 'turn') + '.msgs');
      const msgs = fs.readFileSync(f, 'utf8').trim().split('\\n').map((l) => JSON.parse(l)).map((c) => (typeof c === 'string' ? c : JSON.stringify(c)));
      console.log(JSON.stringify({
        status: t.status, pending: t.pending, lastMode: t.lastMode ?? null, asking: !!t.asking,
        card: { answered: !!ev.answered, byOrchestrator: !!ev.byOrchestrator, closed: ev.closed ?? null, deciding: !!ev.deciding, dockShows: askIsOpen(ev), qa: (ev.qa ?? []).map((q) => ({ option: q.option, answered: !!q.a, fromChat: !!q.fromChat })) },
        resumeMode: after.filter((e) => e.kind === 'user' && e.by === 'system').map((e) => e.mode),
        resumeToldQuestionOnly: msgs.slice(1).some((m) => /It is a question, not a choice/.test(m)),
        agentGot: msgs.slice(1).map((m) => m.slice(0, 90)),
        orchestrator: after.filter((e) => e.kind === 'user' && e.by === 'orchestrator').map((e) => e.text),
        orchestratorRows: after.filter((e) => e.kind === 'orchestrator').map((e) => e.action),
        answers: after.filter((e) => e.kind === 'assistant').length,
      }));
      process.exit(0);
    `);
    const judges = fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length - judgesBefore;
    console.log(`[${reply}] before the restart: ${JSON.stringify(one.before)}; after: ${got}; judges after the restart: ${judges}`);
    const r = JSON.parse(got) as { status: string; pending: string; card: { answered: boolean; byOrchestrator: boolean; dockShows: boolean }; orchestrator: string[] };
    assert.deepEqual(r.orchestrator, [], `after Sam's question on option B, the orchestrator sent the agent on: ${got}, judges after the restart: ${judges}`);
    assert.equal(judges, 0, `the orchestrator decided after an answer to a question on a card: ${got}`);
    assert.equal(r.card.answered, false, `the card was answered although Sam only asked: ${got}`);
    assert.equal(r.card.dockShows, true, `the card no longer waits for Sam: ${got}`);
    assert.equal(r.pending, 'ask', `the chat no longer waits on the card: ${got}`);
  } finally {
    fs.rmSync(path.join(log, 'judge-message'), { force: true });
  }
}

test('a question on a card option whose turn a restart cut off: after the answer no orchestrator, the card stays open', () => cardCase('card-answer'));

test('the same when the answer ends with a question of the agent: no orchestrator answers it, the card stays open', () => cardCase('card-answer-ask'));
