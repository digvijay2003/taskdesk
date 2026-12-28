// A chat that waits at its provider's usage limit with a known reset goes on by itself once the reset passed, on every
// engine (wakeups.ts, `wakeAtReset` in runner.ts). Before, only Claude on a server had a wake-up: a Codex, Antigravity,
// ACP or own-loop chat with no other subscription waited at "resets at …" until the person pressed Resume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-limitwake-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
for (const k of ['GH_TOKEN', 'ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'TASKDESK_ACCOUNT_TEST_TOKEN']) delete process.env[k];
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_RELAY = 'off';
process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'empty-secrets');

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
// The run-as wrapper: Codex answers with the events of its n-th run (`<unit>.events.<n>`, else `<unit>.events`); Sam
// has no Claude account, so no other subscription can take over.
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
[ "$cmd" = stop ] && exit 0
user=$1 mode=$2 unit=$3; shift 3
if [ "$mode" = codex ]; then
  case "$*" in *"mcp list --json") echo '[]'; exit 0;; esac
  # No app-server here: Codex runs as \`codex exec\`.
  case "$*" in *app-server*) exit 1;; esac
  case "$*" in *"login status") echo "Logged in using ChatGPT"; exit 0;; esac
  echo "$unit" >> "$L/codex-runs"
  n=$(grep -cx "$unit" "$L/codex-runs")
  f="$L/$unit.events.$n"; [ -f "$f" ] || f="$L/$unit.events"
  cat > /dev/null
  [ -f "$f" ] && cat "$f"
  exit 0
fi
echo "$unit" >> "$L/runs"
exit 1
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: false, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex-fb', kind: 'codex', name: 'OpenAI Codex', models: [''] }]));

const store = await import('./store.ts');
const { send, stop, providerLimitedUntil } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const codexRuns = (id: string) => {
  const file = path.join(log, 'codex-runs');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter((l) => l === unitForTask(id)).length : 0;
};
const lines = (events: object[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n';

test('a Codex chat at its usage limit goes on by itself on Codex once the limit resets', async (t) => {
  // Given: Codex is at its limit for 2 seconds; no other subscription could take over.
  const task = store.createTask({ prompt: 'p', cwd: work, model: '', provider: 'codex-fb', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  t.after(() => {
    stop(task.id);
    store.deleteTask(task.id);
  });
  const prefix = path.join(log, unitForTask(task.id));
  const limit = "You've hit your usage limit. Try again in 2 seconds.";
  fs.writeFileSync(`${prefix}.events.1`, lines([{ type: 'thread.started', thread_id: `th-${task.id}` }, { type: 'turn.started' }, { type: 'error', message: limit }, { type: 'turn.failed', error: { message: limit } }]));
  fs.writeFileSync(`${prefix}.events`, lines([
    { type: 'thread.started', thread_id: `th-${task.id}` },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Done after the reset' } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } },
  ]));
  // When
  const t0 = Date.now();
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
  // Then: it waits at the limit, with its wake-up in its record
  const waiting = store.getTask(task.id)!;
  assert.equal(waiting.pending, 'limit', JSON.stringify(store.getEvents(task.id).slice(-3)));
  assert.equal(waiting.provider, 'codex-fb');
  assert.ok(waiting.limitResetsAt && waiting.limitResetsAt > Date.now(), `the reset time shows: ${JSON.stringify({ at: waiting.limitResetsAt, now: Date.now(), took: Date.now() - t0 })}`);
  assert.deepEqual(waiting.wakeups?.due?.map((w) => [w.reason, w.at, w.provider]), [['reset', waiting.limitResetsAt, 'codex-fb']]);
  assert.equal(providerLimitedUntil('sam', 'codex-fb'), waiting.limitResetsAt);
  assert.equal(codexRuns(task.id), 1);
  // Then: after the reset it goes on on Codex by itself
  await until('the chat went on on Codex after the reset', () => codexRuns(task.id) >= 2 && store.getEvents(task.id).some((e) => e.kind === 'assistant' && e.text === 'Done after the reset'), 15_000);
  const resumed = store.getEvents(task.id).filter((e) => e.kind === 'user' && e.by === 'system' && /The usage limit of OpenAI Codex is over\. Continue where you stopped\./.test(e.text));
  assert.equal(resumed.length, 1, 'one resume, no double');
  const cur = store.getTask(task.id)!;
  assert.equal(cur.provider, 'codex-fb');
  assert.equal(cur.limitResetsAt ?? null, null);
  assert.ok(!cur.wakeups?.due?.some((w) => w.reason === 'reset'), 'the wake-up is used up');
});

test('a wake-up for a chat that no longer waits does nothing', async (t) => {
  // Given: a Codex chat at its limit for 1.5 s, which the person moves on by hand before the reset
  const task = store.createTask({ prompt: 'p', cwd: work, model: '', provider: 'codex-fb', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  t.after(() => {
    stop(task.id);
    store.deleteTask(task.id);
  });
  const prefix = path.join(log, unitForTask(task.id));
  const limit = "You've hit your usage limit. Try again in 1.5 seconds.";
  fs.writeFileSync(`${prefix}.events.1`, lines([{ type: 'thread.started', thread_id: `th-${task.id}` }, { type: 'turn.started' }, { type: 'turn.failed', error: { message: limit } }]));
  fs.writeFileSync(`${prefix}.events`, lines([
    { type: 'thread.started', thread_id: `th-${task.id}` },
    { type: 'turn.started' },
    { type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Answered the person' } },
    { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } },
  ]));
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
  const at = store.getTask(task.id)!.limitResetsAt!;
  assert.equal(store.getTask(task.id)!.pending, 'limit');
  // When: the person's reply runs first and the chat leaves the wait
  await send(task.id, 'go on now', 'wait', 'person', undefined, { person: 'sam' });
  await until('the reply ran', () => codexRuns(task.id) >= 2 && !store.getTask(task.id)!.busy);
  const runs = codexRuns(task.id);
  await until('the reset passed', () => Date.now() > at + 500, 5000);
  // Then
  assert.equal(codexRuns(task.id), runs, 'no turn from the stale wake-up');
  assert.ok(!store.getEvents(task.id).some((e) => e.kind === 'user' && /usage limit of OpenAI Codex is over/.test(e.text)));
});
