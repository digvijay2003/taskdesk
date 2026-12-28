// The silence watchdog (turnwatch.ts) for Claude Code and Codex, end to end with the fake engines of stopsend.test.ts:
// a first session that opens a tool call and then sends nothing more (until its `.release` file, which never comes)
// stands for a hung engine. The watchdog ends the turn as an error, never as a Stop; the next try or subscription
// takes over. The Antigravity case is agyturnwatch.test.ts.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-turnwatch-engines-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
// The watchdog in test time: 0.6 s without output, 1.2 s with a tool call open (checked every 200 ms).
process.env.TASKDESK_TURN_SILENCE_MIN = '0.01';
process.env.TASKDESK_TURN_TOOL_SILENCE_MIN = '0.02';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '1500';
process.env.TASKDESK_CODEX_SYSTEM_CHECK = process.execPath;
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake Claude Code (session <unit>.<k>): reads a turn's first message at once (logged "read:<text>") and starts a Bash
// call that runs until <unit>.<k>.release exists; messages that come meanwhile wait (logged "queued:<text>"). The
// first session of a task does not end when its input closes, only on SIGTERM (exit 1 with <unit>.fail-on-stop).
// <unit>.<k>.fail makes session k exit 1 during its step, with the file's text on stderr. <unit>.<k>.hold: session k
// (Codex: <unit>.codex.<k>) gets its first message and never reads it.
const fakeClaude = path.join(dir, 'fake-claude.mjs');
fs.writeFileSync(
  fakeClaude,
  `import fs from 'node:fs';
import readline from 'node:readline';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG, first = unit.endsWith('.0'), task = L + '/' + unit.split('.')[0];
const ev = (s) => fs.appendFileSync(L + '/' + unit + '.events', s.replace(/\\n/g, ' ') + '\\n');
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const sid = 's-' + unit;
const msg = (role, content) => ({ type: role, message: { id: 'm-' + Math.random(), type: 'message', role, model: 'x', content, stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'u-' + Math.random() });
const read = (m) => { out({ type: 'user', message: m.message, session_id: sid, parent_tool_use_id: null, uuid: m.uuid, isReplay: true }); ev('read:' + m.message.content); };
let busy = false, inited = false;
const pending = [];
const startTurn = (m) => {
  if (!inited) { inited = true; out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i-' + Math.random() }); }
  busy = true;
  read(m);
  out(msg('assistant', [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'sleep' } }]));
  ev('tool-start');
  const timer = setInterval(() => {
    if (fs.existsSync(L + '/' + unit + '.fail')) { process.stderr.write(fs.readFileSync(L + '/' + unit + '.fail', 'utf8') + '\\n'); process.exit(1); }
    if (fs.existsSync(L + '/' + unit + '.limit')) {
      clearInterval(timer);
      out({ ...msg('assistant', [{ type: 'text', text: "You've hit your session limit" }]), error: 'rate_limit' });
      out({ type: 'result', subtype: 'success', is_error: true, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
      return;
    }
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(timer);
    out(msg('user', [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }]));
    for (const p of pending.splice(0)) read(p);
    out(msg('assistant', [{ type: 'text', text: 'done' }]));
    busy = false;
    out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: '', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r-' + Math.random() });
  }, 50);
};
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  } else if (m.type === 'control_request' && m.request?.subtype === 'cancel_async_message') {
    const i = pending.findIndex((p) => p.uuid === m.request.message_uuid);
    if (i >= 0) { out({ type: 'command_lifecycle', command_uuid: pending[i].uuid, state: 'cancelled', session_id: sid, uuid: 'l-' + Math.random() }); pending.splice(i, 1); }
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { cancelled: i >= 0 } } });
  } else if (m.type === 'control_request') {
    out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  } else if (m.type === 'user') {
    if (busy) { pending.push(m); ev('queued:' + m.message.content); }
    else if (fs.existsSync(L + '/' + unit + '.hold')) ev('held:' + m.message.content);
    else startTurn(m);
  }
});
process.stdin.on('end', () => { ev('end'); if (!first) process.exit(0); });
process.on('SIGTERM', () => { ev('sigterm'); process.exit(fs.existsSync(task + '.fail-on-stop') ? 1 : 0); });
`,
);

// Fake Codex (start <unit>.codex.<k>): saves its prompt (stdin) to <unit>.codex.<k>.prompt and starts a turn. The first
// start of a task works until SIGTERM, then exits 2 s later (1 with <unit>.fail-on-stop). A later start answers once
// <unit>.codex.<k>.release exists, or fails at once with "out of credits" when <unit>.codex-out-of-credits exists. The
// first start's turn fails once <unit>.codex.0.fail exists.
const fakeCodex = path.join(dir, 'fake-codex.mjs');
fs.writeFileSync(
  fakeCodex,
  `import fs from 'node:fs';
const unit = process.env.FAKE_UNIT, L = process.env.FAKE_LOG, first = unit.endsWith('.0'), task = L + '/' + unit.split('.')[0];
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
let prompt = '';
process.stdin.on('data', (d) => (prompt += d));
process.stdin.on('end', () => {
  // Written whole in one rename: the test polls for the file and must never read it half written (empty).
  fs.writeFileSync(L + '/' + unit + '.prompt.tmp', prompt);
  fs.renameSync(L + '/' + unit + '.prompt.tmp', L + '/' + unit + '.prompt');
  if (fs.existsSync(L + '/' + unit + '.hold')) return void setInterval(() => {}, 1000);
  out({ type: 'thread.started', thread_id: 'th-' + unit.split('.')[0] });
  out({ type: 'turn.started' });
  out({ type: 'item.started', item: { type: 'command_execution', id: 'c1', command: 'sleep', aggregated_output: '', status: 'in_progress' } });
  if (first) {
    process.on('SIGTERM', () => setTimeout(() => process.exit(fs.existsSync(task + '.fail-on-stop') ? 1 : 0), 2000));
    setInterval(() => {
      if (!fs.existsSync(L + '/' + unit + '.fail')) return;
      out({ type: 'turn.failed', error: { message: 'The model stopped.' } });
      process.exit(1);
    }, 50);
    return;
  }
  if (fs.existsSync(task + '.codex-out-of-credits')) {
    out({ type: 'turn.failed', error: { message: 'Your workspace is out of credits.' } });
    process.stderr.write('Reading prompt from stdin...\\n');
    process.exit(1);
  }
  const t = setInterval(() => {
    if (!fs.existsSync(L + '/' + unit + '.release')) return;
    clearInterval(t);
    out({ type: 'item.completed', item: { type: 'agent_message', id: 'i1', text: 'Done' } });
    out({ type: 'turn.completed', usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
    process.exit(0);
  }, 50);
});
`,
);

// The run-as wrapper: start runs the fake Claude Code or Codex; each start of a unit gets its own number k.
fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
# <mode>.slow (e.g. kit.slow): every call of that mode takes 1.5 s, as on a loaded CI runner.
if [ -e "$L/$mode.slow" ]; then sleep 1.5; fi
# The orchestrator's judge starts as a turn ends: it must write nothing.
case "$unit" in td-judge-*) exit 0 ;; esac
if [ "$mode" = codex ]; then
  case "$*" in *"login status") if [ -e "$L/hold-login" ]; then touch "$L/login-started"; while [ -e "$L/hold-login" ]; do sleep 0.05; done; touch "$L/login-done"; fi; echo "Logged in using ChatGPT"; exit 0;; *"mcp list --json") echo '[]'; exit 0;; *app-server*) exit 1;; esac
fi
n=0
while [ $# -gt 0 ] && [ "$1" != -- ]; do [ "$1" = --secrets ] && n=$2; shift; done
for ((i = 0; i < n; i++)); do IFS= read -r line; done
# A script as the person (the code snapshot before a turn, gitsnap.ts): plain bash.
if [ "$mode" = pty ]; then [ "$1" = -- ] && shift; exec bash "$@"; fi
if [ "$mode" = codex ]; then
  k=$(ls "$L" | grep -c "^$unit\\.codex\\.[0-9]*\\.start$")
  touch "$L/$unit.codex.$k.start"
  FAKE_UNIT=$unit.codex.$k FAKE_LOG=$L exec '${process.execPath}' '${fakeCodex}'
fi
k=$(ls "$L" | grep -c "^$unit\\.[0-9]*\\.events$")
touch "$L/$unit.$k.events"
FAKE_UNIT=$unit.$k FAKE_LOG=$L exec '${process.execPath}' '${fakeClaude}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam'), person('tess', 'Tess')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'codex-test', kind: 'codex', name: 'OpenAI Codex', key: 'OPENAI_API_KEY', models: [''] }]));
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
const { writeProviderKey } = await import('./tokenstore.ts');
writeProviderKey('sam', 'OPENAI_API_KEY', 'oa-sam-secret');

const store = await import('./store.ts');
const accounts = await import('./accounts.ts');
const { send, stop, isRunning } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));


type Engine = 'claude' | 'codex';
const SAM = { person: 'sam' };

for (const engine of ['claude', 'codex'] as Engine[]) {
  // The waits are longer than `until`'s 10 s default for a loaded CI runner. The flake they once covered had another
  // cause: the watchdog counted Dreamshift's own preparation as the engine's silence and ended the turn before Codex
  // started (turnClock, PREP_MS; the test below).
  test(`${engine}: a turn that sends nothing more and never ends is ended by the watchdog as an error`, { timeout: 60_000 }, async () => {
    const t = store.createTask({ prompt: 'p', cwd: work, model: engine === 'codex' ? '' : 'opus', ...(engine === 'codex' ? { provider: 'codex-test' } : {}), owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
    const unit = unitForTask(t.id);
    void send(t.id, 'start the long job', 'continue', 'person', undefined, SAM);
    const first = engine === 'codex' ? `${unit}.codex.0.start` : `${unit}.0.events`;
    await until('the first session started', () => fs.existsSync(path.join(log, first)), 30_000);
    // The turn ended by itself: a retry note naming the stall, or a move to another subscription after a failed turn.
    await until('the watchdog ended the turn', () => store.getEvents(t.id).some((e) => (e.kind === 'status' && /stopped answering/.test(e.text)) || (e.kind === 'activity' && /after a failed turn/.test(e.text))), 20_000);
    assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'activity' && e.text === 'Stopped').length, 0, 'no Stop');
    stop(t.id);
    await until('no turn runs', () => !isRunning(t.id), 20_000);
  });

  // Dreamshift's own steps before the engine starts (here the memory brief, a `kit` call) can take longer than the
  // engine's silence limit on a loaded CI runner. They are no silence of the engine: the turn must not end before the
  // engine ever started (the turn then ended with no session, and the Codex case of the test above flaked).
  test(`${engine}: a preparation slower than the silence limit does not end the turn before the engine starts`, { timeout: 60_000 }, async () => {
    const slow = path.join(log, 'kit.slow');
    fs.writeFileSync(slow, '');
    try {
      const t = store.createTask({ prompt: 'p', cwd: work, model: engine === 'codex' ? '' : 'opus', ...(engine === 'codex' ? { provider: 'codex-test' } : {}), owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
      const unit = unitForTask(t.id);
      void send(t.id, 'start the long job', 'continue', 'person', undefined, SAM);
      const first = engine === 'codex' ? `${unit}.codex.0.start` : `${unit}.0.events`;
      await until('the first session started after the slow preparation', () => fs.existsSync(path.join(log, first)), 20_000);
      // Then the engine's own silence ends it, as above.
      await until('the watchdog ended the turn', () => store.getEvents(t.id).some((e) => (e.kind === 'status' && /stopped answering/.test(e.text)) || (e.kind === 'activity' && /after a failed turn/.test(e.text))), 20_000);
      stop(t.id);
      await until('no turn runs', () => !isRunning(t.id), 20_000);
    } finally {
      fs.rmSync(slow, { force: true });
    }
  });
}
