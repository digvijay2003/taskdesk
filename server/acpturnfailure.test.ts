// What an Antigravity turn that ends with a JSON-RPC error does (turnfailure.ts, settleTurn in runner.ts): only a used-up
// quota moves the chat to the owner's next subscription (Claude here) at once; a short outage is tried again on
// Antigravity first; a bad request, a stuck session or an internal error never moves it; and a line a connector logged
// on agy's stderr ("rate limit exceeded, please log in") next to such an answer never marks Antigravity limited or
// signed out.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acp-failure-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
for (const k of ['GH_TOKEN', 'ANTHROPIC_API_KEY', 'CODEX_API_KEY']) delete process.env[k];
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_RELAY = 'off';
process.env.TASKDESK_CRASH_RETRIES = '1';
// Sam's Claude account, the other subscription.
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

const WAITING = "Can't add this prompt to session agy-waiting: the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again";
// Fake agy: the task's session id says how its prompt ends.
const fakeAgy = path.join(dir, 'fake-agy.mjs');
fs.writeFileSync(
  fakeAgy,
  `import readline from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const fail = (id, code, message, data) => out({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') out({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'judge-1' } });
  else if (m.method === 'session/resume') out({ jsonrpc: '2.0', id: m.id, result: { sessionId: m.params.sessionId } });
  else if (m.method === 'session/prompt') {
    const sid = m.params.sessionId;
    if (sid === 'agy-invalid') return fail(m.id, -32602, 'Invalid params: prompt[0] has no type');
    if (sid === 'agy-waiting') return fail(m.id, -32603, ${JSON.stringify(WAITING)});
    if (sid === 'agy-outage') return fail(m.id, -32004, 'The model is overloaded right now');
    if (sid === 'agy-quota') return fail(m.id, -32003, 'Quota exceeded for this model', { resetsAt: 1900000000 });
    if (sid === 'agy-mcp-log') {
      // A connector agy started logs to the same stderr: these are its words, not agy's.
      process.stderr.write('[mcp github] request failed: rate limit exceeded, please log in again\\n');
      return fail(m.id, -32603, 'Internal error');
    }
    out({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '{"action":"escalate","reason":"done"}' } } } });
    out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
  } else if (m.method === 'session/close') out({ jsonrpc: '2.0', id: m.id, result: {} });
});
`,
);

// The run-as wrapper: agy as the fake above; Claude Code fails with a cause that is no provider failure (the error
// card), and counts its starts.
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
[ "$cmd" = stop ] && exit 0
user=$1 mode=$2 unit=$3; shift 3
echo "$mode" >> "$L/$unit.starts"
if [ "$mode" = claude ]; then echo "claude fails here on purpose" >&2; exit 1; fi
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done
[ "$1" = -- ] && shift
[ "$mode" = pty ] && exec bash "$@"
exec '${process.execPath}' '${fakeAgy}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: true, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [] }]));

const store = await import('./store.ts');
const { send, stop, providerLimitedUntil } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');

afterEach(() => {
  for (const t of store.listTasks()) {
    stop(t.id);
    store.deleteTask(t.id);
  }
});
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const SAM = { person: 'sam' };
/** An Antigravity task whose session ends its prompts as `session` says. */
function agyTask(session: string) {
  const t = store.createTask({ prompt: 'p', cwd: work, model: '', provider: 'antigravity', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  store.updateTask(t.id, { sessionId: session, sessionProvider: 'antigravity' });
  return t;
}
const settled = (id: string) => until('the turn settles', () => (!store.getTask(id)?.busy && store.getTask(id)?.status !== 'working') || /Trying again in/.test(lastStatus(id)));
const lastStatus = (id: string) => store.getEvents(id).findLast((e) => e.kind === 'status')?.text ?? '';
const moved = (id: string) => store.getEvents(id).some((e) => e.kind === 'activity' && /^Moved from Google Antigravity to Claude/.test(e.text));
const claudeStarts = (id: string) => {
  const file = path.join(log, `${unitForTask(id)}.starts`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l === 'claude').length : 0;
};

for (const [name, session] of [['a bad request (-32602)', 'agy-invalid'], ['an internal error (-32603)', 'agy-mcp-log']] as const) {
  test(`${name}: the error card on Antigravity, no move to the other subscription`, async () => {
    // Given
    const t = agyTask(session);
    // When
    await send(t.id, 'go', 'continue', 'person', undefined, SAM);
    await settled(t.id);
    // Then
    const cur = store.getTask(t.id)!;
    assert.deepEqual({ provider: cur.provider, pending: cur.pending, limitFailed: cur.limitFailed ?? null, skip: cur.providerRetryAt?.antigravity }, { provider: 'antigravity', pending: 'error', limitFailed: null, skip: undefined });
    assert.ok(!moved(t.id));
    assert.equal(claudeStarts(t.id), 0);
    assert.ok(store.getEvents(t.id).some((e) => e.kind === 'error'));
  });
}

test('a connector\'s "rate limit … log in" on agy\'s stderr next to a JSON-RPC error marks Antigravity neither limited nor signed out', async () => {
  // Given
  const t = agyTask('agy-mcp-log');
  // When
  await send(t.id, 'go', 'continue', 'person', undefined, SAM);
  await settled(t.id);
  // Then
  const cur = store.getTask(t.id)!;
  assert.equal(providerLimitedUntil('sam', 'antigravity'), null);
  assert.equal(cur.limitSignedOut ?? false, false);
  const error = store.getEvents(t.id).findLast((e) => e.kind === 'error');
  assert.ok(error?.kind === 'error' && error.text === 'Internal error', 'the error is the answer, without the connector\'s line');
});

test('agy\'s stuck session (-32603, waiting for an answer): a new session on Antigravity, no move', async () => {
  // Given
  const t = agyTask('agy-waiting');
  // When
  await send(t.id, 'go', 'continue', 'person', undefined, SAM);
  await settled(t.id);
  // Then
  const cur = store.getTask(t.id)!;
  assert.deepEqual({ provider: cur.provider, lostSession: cur.lostSession, sessionId: cur.sessionId ?? null }, { provider: 'antigravity', lostSession: true, sessionId: null });
  assert.match(lastStatus(t.id), /session of this chat is gone; Dreamshift starts a new one .* Trying again in 2 s \(1\/1\)/);
  assert.ok(!moved(t.id));
});

test('a short outage (-32004) is tried again on Antigravity first, and moves on only once that try failed too', async () => {
  // Given
  const t = agyTask('agy-outage');
  // When: the turn fails
  await send(t.id, 'go', 'continue', 'person', undefined, SAM);
  await settled(t.id);
  // Then: the retry waits on Antigravity
  assert.equal(store.getTask(t.id)!.provider, 'antigravity');
  assert.match(lastStatus(t.id), /The model is overloaded right now\. Trying again in 30 s \(1\/1\)/);
  assert.ok(!moved(t.id));
  // When: the next try fails the same way (the person's reply comes before the retry's timer)
  await send(t.id, 'go on', 'continue', 'person', undefined, SAM);
  await until('the task moved', () => moved(t.id));
  // Then
  await until('Claude ran', () => claudeStarts(t.id) === 1 && !store.getTask(t.id)!.busy);
  const cur = store.getTask(t.id)!;
  assert.equal(cur.provider, undefined);
  assert.ok(typeof cur.providerRetryAt?.antigravity === 'number', 'an outage passes: Antigravity is only skipped for a while');
});

test('a used-up quota (-32003) moves to the other subscription at once, as before', async () => {
  // Given
  const t = agyTask('agy-quota');
  // When
  await send(t.id, 'go', 'continue', 'person', undefined, SAM);
  await until('the task moved', () => store.getTask(t.id)?.provider === undefined);
  // Then
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'user' && /Google Antigravity ran out of quota \(Quota exceeded for this model\)\. Dreamshift moved this chat to Claude/.test(e.text)));
  assert.equal(providerLimitedUntil('sam', 'antigravity'), 1_900_000_000_000, 'until the reset agy named');
  await until('Claude ran', () => claudeStarts(t.id) === 1 && !store.getTask(t.id)!.busy);
});
