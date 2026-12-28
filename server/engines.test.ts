// The agent engines as equals (engines.ts): every provider kind has an engine with a full row of caps, the checks that
// differ per engine go through that table, and Codex runs as the task's owner on a shared server through codexas.ts
// and the run-as wrapper (here a fake sudo + wrapper + codex, the real @openai/codex-sdk on top).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Codex } from '@openai/codex-sdk';
import { ENGINES, ENGINE_IDS, can, unsupported, type EngineCaps } from './engines.ts';
import { KINDS, LOOP_KINDS, elsewhereProblem, engineOf, runsElsewhere, type Provider } from './providers.ts';
import { SECRET_KEYS, runAsCommand } from './runas.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const CAPS = Object.keys(ENGINES.claude).filter((k) => k !== 'label') as Exclude<keyof EngineCaps, 'label'>[];

test('every provider kind runs on an engine that has a full row of caps', () => {
  for (const [kind, info] of Object.entries(KINDS)) {
    assert.ok(ENGINE_IDS.includes(info.engine), `${kind}: unknown engine ${info.engine}`);
    for (const c of CAPS) assert.equal(typeof ENGINES[info.engine][c], 'boolean', `${info.engine}.${c}`);
  }
  // Every engine is used by at least one provider kind (no dead rows); the loop by the kinds that can switch to it.
  for (const e of ENGINE_IDS) assert.ok(e === 'loop' ? LOOP_KINDS.size > 0 : Object.values(KINDS).some((k) => k.engine === e), `engine ${e} has no provider`);
});

test('every engine but the own loop runs on a shared server (as the owner); the loop is never picked there', () => {
  for (const e of ENGINE_IDS) assert.equal(can(e, 'sharedServer'), e !== 'loop', e);
});

test('unsupported says why, in words, and null when the engine can', () => {
  for (const e of ENGINE_IDS)
    for (const c of CAPS) {
      const why = unsupported(e, c, 'My provider');
      if (can(e, c)) assert.equal(why, null);
      else assert.match(why!, /My provider/);
    }
  assert.equal(unsupported('codex', 'rewind', 'Codex'), null);
  assert.equal(unsupported('antigravity', 'rewind', 'Gemini'), null);
  assert.equal(unsupported('antigravity', 'compact', 'Gemini'), null);
  assert.equal(unsupported('acp', 'compact', 'ACP'), null);
  assert.equal(unsupported('acp', 'rewind', 'ACP'), null);
  assert.equal(unsupported('loop', 'rewind', 'Loop'), null);
  for (const e of ENGINE_IDS) {
    assert.equal(can(e, 'rewind'), true, `${e}.rewind`);
    assert.equal(can(e, 'compact'), true, `${e}.compact`);
  }
});

test('other places follow the engine caps, then the address', (t) => {
  // On Claude Code (a machine without it would put OpenRouter on the own loop, which runs only here).
  const was = process.env.TASKDESK_OWN_LOOP;
  process.env.TASKDESK_OWN_LOOP = '0';
  t.after(() => (was === undefined ? delete process.env.TASKDESK_OWN_LOOP : (process.env.TASKDESK_OWN_LOOP = was)));
  const p = (kind: Provider['kind'], baseUrl?: string): Provider => ({ id: kind, kind, name: kind, models: [], ...(baseUrl ? { baseUrl } : {}) });
  assert.equal(elsewhereProblem(p('claude'), 'Box', 'Here'), null);
  assert.equal(elsewhereProblem(p('openrouter'), 'Box', 'Here'), null);
  assert.match(elsewhereProblem(p('ollama'), 'Box', 'Here')!, /listens at/);
  // Codex runs on both too, with that machine's own install and sign-in (codexlaunch.ts, codexbroker.ts).
  assert.equal(can(engineOf(p('codex')), 'elsewhere'), true);
  assert.equal(can(engineOf(p('codex')), 'ssh'), true);
  assert.equal(elsewhereProblem(p('codex'), 'Box', 'Here'), null);
  assert.equal(elsewhereProblem(p('codex'), 'Box', 'Here', true), null);
  // Antigravity runs on both, with that machine's own install and sign-in; "Auto" still keeps it here.
  assert.equal(elsewhereProblem(p('antigravity'), 'Box', 'Here'), null);
  assert.equal(elsewhereProblem(p('antigravity'), 'Box', 'Here', true), null);
  assert.equal(runsElsewhere(p('antigravity')), false);
  assert.equal(runsElsewhere(p('claude')), true);
  // On the own loop OpenRouter runs only here (in the service's process).
  process.env.TASKDESK_OWN_LOOP = '1';
  assert.match(elsewhereProblem(p('openrouter'), 'Box', 'Here')!, /runs only on here/);
});

test('the run-as wrapper and runas.ts agree on modes and secret keys', () => {
  const wrapper = fs.readFileSync(path.join(here, '..', 'deploy', 'taskdesk-as'), 'utf8');
  assert.match(wrapper, /^\s*codex\)\s+exe=\/usr\/local\/bin\/codex ;;$/m);
  const lists = [...wrapper.matchAll(/(CLAUDE_CODE_OAUTH_TOKEN(?:\|[A-Z_]+)+)\)/g)].map((m) => m[1].split('|').sort());
  assert.equal(lists.length, 2, 'the --env refusal and the secret shim');
  for (const l of lists) assert.deepEqual(l, [...SECRET_KEYS].sort());
  // CODEX_API_KEY only ever as a secret on stdin.
  const cmd = runAsCommand({ linuxUser: 'td-alice' }, 'codex', ['exec', '--experimental-json'], { cwd: '/home/td-alice/x', unit: 'td-task-a', secrets: { CODEX_API_KEY: 'sk-test' } });
  assert.ok(!cmd.args.join(' ').includes('sk-test'));
  assert.equal(cmd.stdinPrefix, 'CODEX_API_KEY=sk-test\n');
  assert.deepEqual(cmd.args.slice(cmd.args.indexOf('start'), cmd.args.indexOf('start') + 4), ['start', 'td-alice', 'codex', 'td-task-a']);
  assert.throws(() => runAsCommand({ linuxUser: 'td-alice' }, 'codex', [], { cwd: '/home/td-alice', env: { CODEX_API_KEY: 'x' } }), /secret/);
});

// ---- Codex as the owner: the SDK → codexas.ts → sudo → wrapper (mode codex) → codex ----

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-codexas-'));
const log = path.join(dir, 'log');
before(() => {
  fs.mkdirSync(log);
  fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
  // The wrapper: records who/mode/unit/cwd, reads the secret lines, then runs the fake codex with the rest of stdin.
  fs.writeFileSync(
    path.join(dir, 'taskdesk-as'),
    `#!/bin/bash
L='${log}'
cmd=$1; shift
if [ "$cmd" = stop ]; then echo "$*" >> "$L/stop"; exit 0; fi
user=$1 mode=$2 unit=$3; shift 3
n=0 cwd=
while [ "$1" != -- ]; do case "$1" in --secrets) n=$2; shift 2 ;; --cwd) cwd=$2; shift 2 ;; *) shift 2 ;; esac; done
shift
printf '%s\\n' "$user" "$mode" "$unit" "$cwd" > "$L/who"
: > "$L/secrets"
for ((i = 0; i < n; i++)); do IFS= read -r line; echo "$line" >> "$L/secrets"; done
[ "$mode" = codex ] || { echo "mode $mode" >&2; exit 2; }
exec '${dir}/codex' "$@"
`,
    { mode: 0o755 },
  );
  // A fake Codex CLI: the prompt comes on stdin, the turn goes out as the JSONL events of \`codex exec --experimental-json\`.
  fs.writeFileSync(
    path.join(dir, 'codex'),
    `#!/bin/bash
printf '%s\\n' "$@" > '${log}/argv'
prompt=$(cat)
printf '%s' "$prompt" > '${log}/prompt'
echo '{"type":"thread.started","thread_id":"thread-1"}'
echo '{"type":"turn.started"}'
echo '{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"Done as owner"}}'
echo '{"type":"turn.completed","usage":{"input_tokens":3,"cached_input_tokens":0,"output_tokens":2}}'
`,
    { mode: 0o755 },
  );
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the Codex SDK runs a turn as the owner through codexas.ts and the wrapper', async () => {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    TASKDESK_RUNAS_SUDO: path.join(dir, 'sudo'),
    TASKDESK_RUNAS_WRAPPER: path.join(dir, 'taskdesk-as'),
    TASKDESK_CODEX_USER: 'td-alice',
    TASKDESK_CODEX_UNIT: 'td-task-abc',
    TASKDESK_CODEX_CWD: '/home/td-alice/project',
    TASKDESK_MCP_TOKEN: 'mcp-task-token',
  };
  const codex = new Codex({ codexPathOverride: path.join(here, 'codexas.ts'), apiKey: 'sk-owner', env });
  const thread = codex.startThread({ workingDirectory: '/home/td-alice/project', skipGitRepoCheck: true, model: 'gpt-test' });
  const r = await thread.run('Hello from the task');
  assert.equal(r.finalResponse, 'Done as owner');
  assert.equal(thread.id, 'thread-1');
  assert.deepEqual(fs.readFileSync(path.join(log, 'who'), 'utf8').trim().split('\n'), ['td-alice', 'codex', 'td-task-abc', '/home/td-alice/project']);
  // The key went in as a secret line on stdin, never in argv; the prompt follows it untouched.
  assert.equal(fs.readFileSync(path.join(log, 'secrets'), 'utf8'), 'CODEX_API_KEY=sk-owner\nTASKDESK_MCP_TOKEN=mcp-task-token\n');
  assert.equal(fs.readFileSync(path.join(log, 'prompt'), 'utf8'), 'Hello from the task');
  const argv = fs.readFileSync(path.join(log, 'argv'), 'utf8');
  assert.match(argv, /^exec$/m);
  assert.match(argv, /^gpt-test$/m);
  assert.ok(!argv.includes('sk-owner') && !argv.includes('mcp-task-token'));
});

test('codexas.ts refuses without a person to run as', async () => {
  const codex = new Codex({ codexPathOverride: path.join(here, 'codexas.ts'), env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } });
  await assert.rejects(codex.startThread({ skipGitRepoCheck: true }).run('x'), /not an agent user|codexas/);
});

test('Codex keeps the JSONL failure when exec exits with only the stdin banner', async () => {
  const { codexStreamFailure, codexExitFailure } = await import('./runner.ts');
  const provider = { id: 'codex', kind: 'codex' as const, name: 'OpenAI Codex', models: [''] };
  const exit = 'Codex Exec exited with code 1: Reading prompt from stdin...\n';
  const show = (outcome: Parameters<typeof codexExitFailure>[0]) => codexExitFailure(outcome, exit, provider, 'Alice');
  const credits = { error: null, limit: null };
  const text = 'Your workspace is out of credits. Ask your workspace owner to refill in order to continue.';
  codexStreamFailure(credits, text);
  codexStreamFailure(credits, text); // Both `error` and `turn.failed` carry the same message.
  assert.deepEqual(credits, { error: null, limit: { text, resetsAt: null } });
  assert.equal(show(credits), null);

  const failure = { error: null, limit: null };
  codexStreamFailure(failure, 'The selected model is unavailable.');
  assert.equal(show(failure), 'The selected model is unavailable.');
  assert.equal(show({ error: null, limit: null }), 'Codex stopped (exit code 1) without saying why. Send the message again to go on.');
  assert.match(show({ error: '401 Unauthorized', limit: null }) ?? '', /not signed in for Alice/);
  // The app-server named the kind: its 401 in the codexErrorInfo is the sign-in, and a named outage is not read again
  // from the words (a log line about a 401 on its stderr).
  const signedOut = { error: null, limit: null };
  codexStreamFailure(signedOut, 'Your session ended.', 'unauthorized');
  assert.match(show(signedOut) ?? '', /not signed in for Alice/);
  const outage = { error: null, limit: null };
  codexStreamFailure(outage, 'stream disconnected: 401 Unauthorized while reconnecting', 'serverOverloaded');
  assert.equal(show(outage), 'stream disconnected: 401 Unauthorized while reconnecting');
});

test('a Codex exit without a failure of its own drops the banner and connector warnings, keeps real errors', async () => {
  const { codexExitText } = await import('./runner.ts');
  const warn = (s: string) => `2026-12-14T01:06:00.965720Z  WARN codex_mcp_startup: MCP server unavailable server_name="${s}" reason="initialization failed"`;
  const noise = `Codex Exec exited with code 1: Reading prompt from stdin...\n${warn('a')}\n${warn('a')}\n`;
  assert.equal(codexExitText(noise), 'Codex stopped (exit code 1) without saying why. Send the message again to go on.');
  const real = `${noise}2026-12-14T01:08:37.000000Z ERROR codex_exec: stream disconnected before completion\n`;
  assert.equal(codexExitText(real), 'Codex Exec exited with code 1: 2026-12-14T01:08:37.000000Z ERROR codex_exec: stream disconnected before completion');
  assert.equal(codexExitText('Codex Exec exited with code 2: \x1b[31merror: unexpected argument\x1b[0m'), 'Codex Exec exited with code 2: error: unexpected argument');
  assert.equal(codexExitText('something else'), 'something else');
});

test('a Codex turn without a sign-in says how to sign in, not the raw transport error', async () => {
  const { CODEX_SIGNED_OUT, codexSignedOut } = await import('./runner.ts');
  assert.ok(CODEX_SIGNED_OUT.test('Codex Exec exited with code 1: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header'));
  assert.match(codexSignedOut({ id: 'codex', kind: 'codex', name: 'OpenAI Codex', models: [''] }, 'Alice'), /not signed in for Alice\. Sign in with ChatGPT/);
  const { agySignedOut } = await import('./runner.ts');
  assert.match(agySignedOut({ id: 'agy', kind: 'antigravity', name: 'Google Antigravity', models: [''] } as never, 'Tim'), /not signed in for Tim: Tim signs in once/);
  const { notABug } = await import('./bugreport.ts');
  assert.ok(notABug(agySignedOut({ id: 'agy', kind: 'antigravity', name: 'Google Antigravity', models: [''] } as never, 'Tim')));
  assert.ok(notABug(elsewhereProblem({ id: 'ollama', kind: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434', models: [''] }, 'My Mac', 'Server')!));
  // Both move the task on to the next ready provider (Claude first), like a quota hit.
  const { signedOutError } = await import('./fallback.ts');
  assert.ok(signedOutError(agySignedOut({ id: 'agy', kind: 'antigravity', name: 'Google Antigravity', models: [''] } as never, 'Tim')));
  assert.ok(signedOutError(codexSignedOut({ id: 'codex', kind: 'codex', name: 'OpenAI Codex', models: [''] }, 'Alice')));
});
