// A question after a done card: the person asks something in the reply box ("continue", with a "?") and the agent only
// answers in plain text. The task goes back to its done card, and the message is stamped `asks`, so every client keeps
// the done card open under the answer (web/dock.ts openDoneOf, the iPhone's dockDone) instead of a dead end.
// Runs against a fake sudo, a fake run-as wrapper and a fake Claude Code speaking the SDK's stream-json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until as pollUntil } from './testuntil.ts';
import { answerText, pagesOf } from '../web/multiask.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-qturn-'));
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
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '1500';
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code: every turn answers with one line of text and ends (the orchestrator's unit only notes it ran).
const fake = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fake,
  `import fs from 'node:fs';
import readline from 'node:readline';
import { createHash } from 'node:crypto';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG;
const judge = unit.startsWith('td-judge-');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const h = createHash('sha256').update(unit + Date.now()).digest('hex');
const sid = [h.slice(0, 8), h.slice(8, 12), '4' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-');
let started = false;
const said = (id, text) => out({ type: 'assistant', message: { id, type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, session_id: sid, uuid: 'u-' + id });
const end = (text) => { out({ type: 'result', subtype: 'success', is_error: false, result: text, session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r1' }); process.exit(0); };
// "Which time …?": the answer, then report_done with the answer as its summary (through the SDK's in-process taskdesk
// server, like Claude Code), then the answer once more: what a session did in #1181.
const ANSWER = 'The answer said 14:30.';
let doneCall = null;
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_response' && doneCall && m.response?.request_id === doneCall) {
    doneCall = null;
    fs.writeFileSync(L + '/' + unit + '.done-reply', JSON.stringify(m.response));
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] }, parent_tool_use_id: null, session_id: sid, uuid: 'tr1' });
    said('m3', ANSWER);
    end(ANSWER);
    return;
  }
  if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
    return;
  }
  // A message sent while the agent still answers "Why is the cache cold?": the turn ends after it.
  if (m.type === 'user' && started) {
    out({ ...m, session_id: sid, isReplay: true });
    said('m2', 'Half of it is done.');
    return end('Half of it is done.');
  }
  if (m.type !== 'user' || started) return;
  started = true;
  fs.appendFileSync(L + '/' + unit + '.events', (judge ? 'judge' : 'turn') + '\\n');
  if (!judge) fs.appendFileSync(L + '/' + unit + '.input', JSON.stringify(m.message) + '\\n');
  out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + unit });
  if (judge) return;
  out({ ...m, session_id: sid, isReplay: true });
  if (JSON.stringify(m.message).includes('cache cold')) return fs.writeFileSync(L + '/' + unit + '.asked', '');
  if (JSON.stringify(m.message).includes('Which time')) {
    said('m1', ANSWER);
    out({ type: 'assistant', message: { id: 'm2', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: 'tu1', name: 'mcp__taskdesk__report_done', input: { summary: ANSWER } }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, session_id: sid, uuid: 'u-m2' });
    doneCall = 'c-done';
    out({ type: 'control_request', request_id: doneCall, request: { subtype: 'mcp_message', server_name: 'taskdesk', message: { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'report_done', arguments: { summary: ANSWER } } } } });
    return;
  }
  // A status question in the middle of work: the agent looks at something (one tool call), answers, and ends its turn
  // on the next step, as Grok did.
  if (JSON.stringify(m.message).includes('How far are you')) {
    out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'tool_use', id: 'tb1', name: 'Bash', input: { command: 'gh run list' } }], stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, session_id: sid, uuid: 'u-m1' });
    out({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tb1', content: 'queued' }] }, parent_tool_use_id: null, session_id: sid, uuid: 'tr-b1' });
    said('m2', 'The test job is still queued. I check the runner link now.');
    return end('The test job is still queued. I check the runner link now.');
  }
  if (JSON.stringify(m.message).includes('Just asking')) { said('m1', 'It is at step 3.'); return end('It is at step 3.'); }
  if (JSON.stringify(m.message).includes('import fail')) { said('m1', 'Stripe says usage limit reached.'); return end('Stripe says usage limit reached.'); }
  if (JSON.stringify(m.message).includes('open the PR')) { said('m1', 'Not logged in to GitHub here: run gh auth login, then I can open the PR.'); return end('Not logged in to GitHub here: run gh auth login, then I can open the PR.'); }
  out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'Because the cache was cold.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }, parent_tool_use_id: null, session_id: sid, uuid: 'a1' });
  out({ type: 'result', subtype: 'success', is_error: false, result: 'Because the cache was cold.', session_id: sid, total_cost_usd: 0, duration_ms: 1, duration_api_ms: 1, num_turns: 1, usage: {}, modelUsage: {}, permission_denials: [], uuid: 'r1' });
  process.exit(0);
});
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
[ "$1" = -- ] && shift
# The real wrapper sets HOME for the child (systemd-run -E HOME=…); sudo's environment has none.
export HOME='${dir}'
# A read the runner does as the person (the compaction summary from the session file): a plain shell command.
if [ "$1" = -c ] || [ "$1" = bash ]; then exec /bin/bash "$@"; fi
echo $$ > "$L/$unit.pid"
FAKE_UNIT=$unit FAKE_LOG=$L exec '${process.execPath}' '${fake}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: true, git: { name: 'sam', email: 'sam@example.com' }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));

const store = await import('./store.ts');
const voice = await import('./voice.ts');
const { benchWav } = await import('./speech/bench.ts');
const { send, isRunning } = await import('./runner.ts');
const { openDoneOf } = await import('../web/dock.ts');
// The runner may still write its log while the process exits: a leftover tmp folder is fine, a crash is not.
process.on('exit', () => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});

const until = (what: string, ok: () => boolean, ms = 10_000) =>
  pollUntil(what, ok, ms, {
    poll: 50,
    detail: () => {
      const dump = store.listTasks().map((t) => [t.id, t.status, t.pending, store.getEvents(t.id).map((e) => e.kind)]);
      return `${JSON.stringify(dump)} ${fs.readdirSync(log)}`;
    },
  });
const newTask = () => store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });

test('a question after a done card: the answer shows with the done card, the message is stamped asks', async () => {
  const task = newTask();
  const d = store.addEvent(task.id, { kind: 'done', summary: 'Shipped.', links: [], nextSteps: [{ label: 'Deploy', description: 'Ship it', kind: 'here' }] });
  store.updateTask(task.id, { status: 'input', pending: 'done' });
  await send(task.id, 'Why was the first run slow?', 'continue', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !isRunning(task.id) && store.getEvents(task.id).some((e) => e.kind === 'assistant'));
  await until('back to the done card', () => store.getTask(task.id)?.pending === 'done');
  const t = store.getTask(task.id)!;
  assert.equal(t.status, 'input');
  const msg = store.getEvents(task.id).find((e) => e.kind === 'user');
  assert.ok(msg?.kind === 'user' && msg.asks === true, JSON.stringify(msg));
  assert.equal(openDoneOf(store.getEvents(task.id) as never)?.id, d.id, 'the clients show the done card again');
});

const choiceCard = (taskId: string) => {
  const card = store.addEvent(taskId, { kind: 'ask', question: 'Which region?', options: [{ label: 'EU (Recommended)', reply: 'EU' }, { label: 'US' }], links: [], commands: [] });
  store.updateTask(taskId, { status: 'input', pending: 'ask' });
  return card;
};
const isAnswered = (taskId: string, id: string) => !!(store.getEvents(taskId).find((e) => e.id === id) as { answered?: boolean } | undefined)?.answered;
// What the fake Claude Code read: the first message of the turn whose text has `needle`.
const turnInput = (needle: string) =>
  fs
    .readdirSync(log)
    .filter((f) => f.endsWith('.input'))
    .map((f) => fs.readFileSync(path.join(log, f), 'utf8'))
    .find((s) => s.includes(needle)) ?? '';

test('a side question in the reply box closes the open choice card: the agent decides whether it comes back', async () => {
  const task = newTask();
  const card = choiceCard(task.id);
  // The reply box sends the open card's id along.
  await send(task.id, 'What are the options again?', 'continue', 'person', card.id, { person: 'sam' });
  assert.equal(isAnswered(task.id, card.id), true, 'the question closes the card');
  await until('the turn ended', () => !isRunning(task.id) && store.getEvents(task.id).some((e) => e.kind === 'assistant'));
  await until('a reply waits', () => store.getTask(task.id)?.pending === 'reply');
  assert.equal(store.getTask(task.id)?.status, 'input');
  assert.equal(isAnswered(task.id, card.id), true, 'the card does not come back by itself');
  const msg = store.getEvents(task.id).find((e) => e.kind === 'user');
  assert.ok(msg?.kind === 'user' && !msg.asks, 'a message that closed a card is never stamped asks');
  const input = turnInput('What are the options again?');
  assert.match(input, /The card is closed now and off the screen/);
  assert.match(input, /put the card up again with ask_user/);
});

test('a pick or a written answer closes the card', async () => {
  for (const text of ['EU', 'Take the US one.', 'EU\n\nbut why not US?']) {
    const task = newTask();
    const card = choiceCard(task.id);
    await send(task.id, text, 'continue', 'person', card.id, { person: 'sam' });
    assert.equal(isAnswered(task.id, card.id), true, text);
    await until('the turn ended', () => !isRunning(task.id) && store.getEvents(task.id).some((e) => e.kind === 'assistant'));
  }
});

test('a message without a question is not stamped', async () => {
  const task = newTask();
  store.addEvent(task.id, { kind: 'done', summary: 'Shipped.', links: [], nextSteps: [] });
  store.updateTask(task.id, { status: 'input', pending: 'done' });
  await send(task.id, 'Now also update the docs.', 'continue', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !isRunning(task.id) && store.getEvents(task.id).some((e) => e.kind === 'assistant'));
  const msg = store.getEvents(task.id).find((e) => e.kind === 'user');
  assert.ok(msg?.kind === 'user' && !msg.asks);
  assert.equal(openDoneOf(store.getEvents(task.id) as never), null, 'the work moved on');
});

test('a question only on a done task: the answer is stored once, no second done card (#1181)', async () => {
  const task = newTask();
  const d = store.addEvent(task.id, { kind: 'done', summary: 'Wrote the summary with the meeting time.', links: [], nextSteps: [] });
  store.updateTask(task.id, { status: 'input', pending: 'done' });
  // Ask (Q): "question only" is the mode wait.
  await send(task.id, 'Which time was in the answer?', 'wait', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !isRunning(task.id) && store.getTask(task.id)?.pending === 'done');
  const reply = fs.readdirSync(log).filter((f) => f.endsWith('.done-reply')).map((f) => fs.readFileSync(path.join(log, f), 'utf8'))[0] ?? '';
  assert.match(reply, /only asked a question/, 'report_done answered the session (held back, not an error loop)');
  const evs = store.getEvents(task.id);
  const answers = evs.filter((e) => e.kind === 'assistant' && e.text.includes('14:30'));
  assert.equal(answers.length, 1, `the answer once: ${JSON.stringify(evs.map((e) => e.kind))}`);
  const dones = evs.filter((e) => e.kind === 'done');
  assert.deepEqual(dones.map((e) => e.id), [d.id], 'no second done card');
  assert.equal(openDoneOf(evs as never)?.id, d.id, 'the done card from before shows again under the answer');
  assert.equal(store.getTask(task.id)?.status, 'input');
});

test("an answer that names another service's usage limit or login is an answer, not Claude at its limit or signed out (#3393)", async () => {
  for (const [ask, answer] of [
    ['Why did the import fail?', 'Stripe says usage limit reached.'],
    ['Can you open the PR?', 'Not logged in to GitHub here: run gh auth login, then I can open the PR.'],
  ]) {
    const task = newTask();
    await send(task.id, ask, 'wait', 'person', undefined, { person: 'sam' });
    await until('the turn ended', () => !isRunning(task.id));
    assert.equal(store.getTask(task.id)?.pending, 'reply', answer);
    assert.ok(store.getEvents(task.id).some((e) => e.kind === 'assistant' && e.text === answer));
  }
});

test('a message while the agent answers a question: an order is judged like any work, another question keeps the done card', async () => {
  for (const [text, pending] of [
    ['OK, now rebuild it.', 'reply'],
    ['And why was it warm before?', 'done'],
  ] as const) {
    const task = newTask();
    const d = store.addEvent(task.id, { kind: 'done', summary: 'Shipped.', links: [], nextSteps: [] });
    store.updateTask(task.id, { status: 'input', pending: 'done' });
    const asked = () => fs.readdirSync(log).filter((f) => f.endsWith('.asked')).length;
    const n = asked();
    void send(task.id, 'Why is the cache cold?', 'continue', 'person', undefined, { person: 'sam' });
    await until('the agent reads the question', () => asked() > n);
    await send(task.id, text, 'continue', 'person', undefined, { person: 'sam' });
    await until('the chat waits', () => !isRunning(task.id) && store.getTask(task.id)?.status === 'input');
    assert.equal(store.getTask(task.id)?.pending, pending, text);
    assert.equal(openDoneOf(store.getEvents(task.id) as never)?.id, pending === 'done' ? d.id : undefined, text);
  }
});

test('Submit on a card with several questions answers it: no question turn, the orchestrator looks at the stop', async () => {
  const task = newTask();
  const ask = { kind: 'ask' as const, question: 'Which region should it run in?', options: [{ label: 'EU' }, { label: 'US' }], more: [{ question: 'Which database?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }], links: [], commands: [] };
  const card = store.addEvent(task.id, ask);
  store.updateTask(task.id, { status: 'input', pending: 'ask' });
  const judged = () => fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;
  const before = judged();
  await send(task.id, answerText(pagesOf(ask), [{ picked: [0] }, { picked: [0] }] as never), 'continue', 'person', card.id, { person: 'sam' });
  assert.equal(isAnswered(task.id, card.id), true);
  await until('the orchestrator looked at the stop', () => judged() > before);
  assert.match(JSON.parse(turnInput('Which region should it run in?')).content, /answered your card "Which region should it run in\?" with this pick/);
});

test('a voice question after a done card: the chat goes back to the done card', async () => {
  voice._resetVoice(async () => 'Why was the first run slow?');
  const task = newTask();
  store.addEvent(task.id, { kind: 'done', summary: 'Shipped.', links: [], nextSteps: [] });
  store.updateTask(task.id, { status: 'input', pending: 'done' });
  const v = voice.saveVoice(benchWav(2), 'sam');
  await send(task.id, '', 'continue', 'person', undefined, { person: 'sam', voice: { id: v.id, seconds: v.seconds } });
  await until('the turn settled', () => !isRunning(task.id) && store.getTask(task.id)?.pending != null);
  assert.equal(store.getTask(task.id)?.pending, 'done');
});

test('a question in the middle of work: the orchestrator looks at the stop, an answer alone goes back quietly', async () => {
  // Seen 2026-12-19 with Grok: "How far are you?" got a check and "I check X now", and the turn ended; with no
  // orchestrator the chat stopped after every status question. A chat that waits for a reply (no card, no done card)
  // is in the middle of work.
  const judged = () => fs.readdirSync(log).filter((f) => f.startsWith('td-judge-') && f.endsWith('.events')).length;
  const task = newTask();
  store.addEvent(task.id, { kind: 'assistant', text: 'The runner is set; I check the test job next.' });
  store.updateTask(task.id, { status: 'input', pending: 'reply' });
  const before = judged();
  await send(task.id, 'How far are you, why did it stop?', 'continue', 'person', undefined, { person: 'sam' });
  await until('the orchestrator looked at the stop', () => judged() > before);
  await until('the chat waits again', () => !isRunning(task.id) && store.getTask(task.id)?.status === 'input' && !store.getTask(task.id)?.judgingStop);
  assert.equal(store.getTask(task.id)?.pending, 'reply');
  assert.equal(store.getEvents(task.id).filter((e) => e.kind === 'orchestrator').length, 0, 'an answer leaves no orchestrator row');
  // A plain answer with no tool call goes back at once, with no orchestrator.
  const quiet = newTask();
  store.addEvent(quiet.id, { kind: 'assistant', text: 'Working on step 3.' });
  store.updateTask(quiet.id, { status: 'input', pending: 'reply' });
  const n = judged();
  await send(quiet.id, 'Just asking: where are you?', 'continue', 'person', undefined, { person: 'sam' });
  await until('the chat waits again', () => !isRunning(quiet.id) && store.getTask(quiet.id)?.status === 'input');
  assert.equal(store.getTask(quiet.id)?.pending, 'reply');
  assert.equal(judged(), n, 'no orchestrator for a plain answer');
});
