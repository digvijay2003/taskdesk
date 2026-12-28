// What a waiting chat keeps across a restart of the service (wakeups.ts): a crash retry that was due goes on once after
// the start (before, its timer lived only in memory and the chat stopped with "restarted while the orchestrator looked
// at this stop"), and a provider at its limit stays skipped until its reset (the limit books are kept on disk; before,
// the next start could send a chat straight back to it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-wakerestart-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
// The run-as wrapper: Codex answers with `<unit>.events`; Claude Code counts its runs and fails with `<unit>.fail-text`.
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
  cat > /dev/null
  [ -f "$L/$unit.events" ] && cat "$L/$unit.events"
  exit 0
fi
echo "$unit" >> "$L/runs"
[ -f "$L/$unit.fail-text" ] && cat "$L/$unit.fail-text" >&2
exit 1
`,
  { mode: 0o755 },
);
const person = { id: 'sam', name: 'Sam', logins: ['sam@example.com'], linuxUser: 'td-sam', admin: false, git: { name: 'Sam', email: 'sam@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person] }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex-fb', kind: 'codex', name: 'OpenAI Codex', models: [''] }]));

const env: Record<string, string | undefined> = {
  ...process.env,
  TASKDESK_DATA: data,
  HOME: dir,
  TASKDESK_PEOPLE_HOME: log,
  TASKDESK_MODE: 'server',
  TASKDESK_MOBILE: '0',
  TASKDESK_RELAY: 'off',
  TASKDESK_CRASH_RETRIES: '1',
  TASKDESK_ACCOUNT_USAGE: 'off',
  TASKDESK_ACCOUNT_TEST_TOKEN: 'tok-test-123',
  TASKDESK_ACCOUNT_TEST_EMAIL: 'team@example.com',
  TASKDESK_ACCOUNT_TEST_SHARED: '*',
  TASKDESK_CODEX_SYSTEM_CHECK: process.execPath,
  TASKDESK_SECRETS_DIR: path.join(dir, 'empty-secrets'),
  TASKDESK_RUNAS_SUDO: path.join(dir, 'sudo'),
  TASKDESK_RUNAS_WRAPPER: path.join(dir, 'taskdesk-as'),
  TASKDESK_CLAUDE: path.join(dir, 'taskdesk-as'),
};
for (const k of ['TASKDESK_SOCKET', 'TASKDESK_ADMIN_SOCKET', 'GH_TOKEN', 'ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'OPENAI_API_KEY']) delete env[k];

/** One run of the service: `code` as a module, its last line of output back. */
function service(code: string) {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd(), env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, `service failed (status=${r.status}, signal=${r.signal}):\nSTDOUT:\n${r.stdout}\nSTDERR:\n${r.stderr}`);
  return r.stdout.trim().split('\n').at(-1) ?? '';
}
const claudeRuns = (unit: string) => (fs.existsSync(path.join(log, 'runs')) ? fs.readFileSync(path.join(log, 'runs'), 'utf8').split('\n').filter((l) => l === unit).length : 0);
const codexRuns = (unit: string) => (fs.existsSync(path.join(log, 'codex-runs')) ? fs.readFileSync(path.join(log, 'codex-runs'), 'utf8').split('\n').filter((l) => l === unit).length : 0);

test('a crash retry that waited when the service stopped runs once after the start, as it would have', () => {
  // Given: service 1. Claude's API is overloaded: the turn waits for its retry in 30 s when the service stops.
  const s1 = JSON.parse(service(`
    import fs from 'node:fs';
    import * as store from './server/store.ts';
    import { send } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';
    const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    // Codex is out for this chat, so the last failed try ends in the error card instead of a move.
    store.updateTask(t.id, { providerRetryAt: { 'codex-fb': null } });
    fs.writeFileSync(${JSON.stringify(log)} + '/' + unitForTask(t.id) + '.fail-text', 'API Error: 529 Overloaded\\n');
    await send(t.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
    store.flushTasks();
    console.log(JSON.stringify({ id: t.id, unit: unitForTask(t.id), task: store.getTask(t.id) }));
    process.exit(0);
  `)) as { id: string; unit: string; task: { status: string; wakeups?: { due?: { reason: string; at: number; note?: string }[]; tries?: { crash?: number } } } };
  assert.equal(s1.task.status, 'working');
  assert.deepEqual(s1.task.wakeups?.due?.map((w) => [w.reason, w.note]), [['retry', 'The Claude Code process stopped unexpectedly. Check where you stopped and continue.']]);
  assert.equal(s1.task.wakeups?.tries?.crash, 1);
  assert.equal(claudeRuns(s1.unit), 1);

  // When: service 2 starts after the retry came due (the time it waited is moved back, as if the service was down)
  const got = JSON.parse(service(`
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { recover, isRunning } from './server/runner.ts';
    const id = ${JSON.stringify(s1.id)};
    const t = store.getTask(id);
    store.updateTask(id, { wakeups: { ...t.wakeups, due: t.wakeups.due.map((w) => ({ ...w, at: Date.now() + 200 })) } });
    recover();
    await until('the retry ran and the chat settled', () => store.getTask(id)?.pending === 'error' && !isRunning(id), 20_000);
    const evs = store.getEvents(id);
    console.log(JSON.stringify({
      task: store.getTask(id),
      notes: evs.filter((e) => e.kind === 'user' && e.by === 'system').map((e) => e.text),
      statuses: evs.filter((e) => e.kind === 'status').map((e) => e.text),
    }));
    process.exit(0);
  `)) as { task: { pending: string; wakeups?: unknown }; notes: string[]; statuses: string[] };

  // Then: the retry ran once (the second try, which fails again: the error card), no restart note
  assert.equal(claudeRuns(s1.unit), 2, `one retry after the restart: ${JSON.stringify(got)}`);
  assert.deepEqual(got.notes, ['The Claude Code process stopped unexpectedly. Check where you stopped and continue.']);
  assert.ok(!got.statuses.some((s) => /restarted/.test(s)), `no restart note: ${JSON.stringify(got.statuses)}`);
  assert.equal(got.task.wakeups ?? null, null, 'nothing left to wake or count');
});

test('a provider at its limit stays skipped after a restart until its reset', () => {
  // Given: service 1. Codex hits its usage limit for five days; the chat moves to Claude.
  const s1 = JSON.parse(service(`
    import fs from 'node:fs';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send, providerLimitedUntil, isRunning } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';
    const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: '', provider: 'codex-fb', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    const limit = "You've hit your usage limit. Try again in 5 days.";
    fs.writeFileSync(${JSON.stringify(log)} + '/' + unitForTask(t.id) + '.events', JSON.stringify({ type: 'turn.failed', error: { message: limit } }) + '\\n');
    fs.writeFileSync(${JSON.stringify(log)} + '/' + unitForTask(t.id) + '.fail-text', 'Something only this test knows\\n');
    await send(t.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
    await until('moved to Claude and settled', () => store.getTask(t.id)?.provider === undefined && !isRunning(t.id), 15_000);
    store.flushTasks();
    console.log(JSON.stringify({ until: providerLimitedUntil('sam', 'codex-fb') }));
    process.exit(0);
  `)) as { until: number | null };
  assert.ok(s1.until && s1.until > Date.now() + 4 * 86_400_000, `Codex is limited for days: ${JSON.stringify(s1)}`);

  // When: service 2. A Claude chat runs out of credits for good, which moves a chat to the next subscription at once.
  const got = JSON.parse(service(`
    import fs from 'node:fs';
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { send, providerLimitedUntil, isRunning } from './server/runner.ts';
    import { unitForTask } from './server/runas.ts';
    const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    fs.writeFileSync(${JSON.stringify(log)} + '/' + unitForTask(t.id) + '.fail-text', 'Your credit balance is too low to access the Anthropic API.\\n');
    await send(t.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
    await until('settled', () => !isRunning(t.id) && store.getTask(t.id)?.status !== 'working', 15_000);
    console.log(JSON.stringify({ until: providerLimitedUntil('sam', 'codex-fb'), unit: unitForTask(t.id), task: store.getTask(t.id) }));
    process.exit(0);
  `)) as { until: number | null; unit: string; task: { provider?: string; pending: string; limitFailed?: string } };

  // Then: Codex is still at its limit, so the chat waits instead of going back to it
  assert.equal(got.until, s1.until, 'the limit survived the restart');
  assert.equal(got.task.provider, undefined, `not moved to Codex: ${JSON.stringify(got.task)}`);
  assert.equal(got.task.pending, 'limit');
  assert.equal(got.task.limitFailed, 'Claude');
  assert.equal(codexRuns(got.unit), 0, 'Codex never ran this chat');
});

test('a chat that waited at a limit before there were wake-up records goes on after the reset too', () => {
  // Given: service 1. A Codex chat waits at its usage limit with a known reset, as written before the records existed
  // (the test before left Codex limited for days on disk: that limit is over here).
  fs.rmSync(path.join(data, 'provider-limits.json'), { force: true });
  const s1 = JSON.parse(service(`
    import fs from 'node:fs';
    import * as store from './server/store.ts';
    import { unitForTask } from './server/runas.ts';
    const t = store.createTask({ prompt: 'p', cwd: ${JSON.stringify(work)}, model: '', provider: 'codex-fb', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    store.updateTask(t.id, { status: 'input', pending: 'limit', limitResetsAt: Date.now() + 1500, sessionId: 'th-' + t.id, sessionProvider: 'codex-fb' });
    const done = [{ type: 'thread.started', thread_id: 'th-' + t.id }, { type: 'turn.started' }, { type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Done after the reset' } }, { type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } }];
    fs.writeFileSync(${JSON.stringify(log)} + '/' + unitForTask(t.id) + '.events', done.map((e) => JSON.stringify(e)).join('\\n') + '\\n');
    store.flushTasks();
    console.log(JSON.stringify({ id: t.id, unit: unitForTask(t.id), wakeups: store.getTask(t.id).wakeups ?? null }));
    process.exit(0);
  `)) as { id: string; unit: string; wakeups: unknown };
  assert.equal(s1.wakeups, null);

  // When: service 2 starts
  const got = JSON.parse(service(`
    import { until } from './server/testuntil.ts';
    import * as store from './server/store.ts';
    import { recover, isRunning } from './server/runner.ts';
    const id = ${JSON.stringify(s1.id)};
    recover();
    await until('the chat went on after the reset', () => store.getEvents(id).some((e) => e.kind === 'assistant' && e.text === 'Done after the reset') && !isRunning(id), 20_000);
    console.log(JSON.stringify({ task: store.getTask(id) }));
    process.exit(0);
  `)) as { task: { pending: string | null; limitResetsAt?: number | null; provider?: string } };

  // Then: it went on on Codex by itself, once
  assert.equal(codexRuns(s1.unit), 1);
  assert.equal(got.task.provider, 'codex-fb');
  assert.equal(got.task.limitResetsAt ?? null, null);
});
