// A message steered into an Antigravity turn while agy waits for the answer to its permission request: agy 1.5.21 refuses
// that session/prompt ("Can't add this prompt to session …: the running prompt is waiting for a permission or question
// answer"). Dreamshift sends the same message again after the step, the turn ends well on the same provider, and the
// message counts as read only once agy took it (seen live: the refusal ended the turn as a provider failure and the
// message was marked read without agy ever getting it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-agy-steer-busy-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [data, log, work]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_MEMORY = 'off';
process.env.TASKDESK_RELAY = 'off';
process.env.TASKDESK_STEER_DELAY_MS = '0';

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// Fake agy 1.5.21: the turn's prompt runs a command, asks for permission, then waits for the go file. A steer that comes
// while the command step is open is refused the way agy refuses it; one after the step is taken.
const fakeAgy = path.join(dir, 'fake-agy.mjs');
fs.writeFileSync(
  fakeAgy,
  `import fs from 'node:fs';
import readline from 'node:readline';
const L = process.env.FAKE_LOG;
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const note = (s) => fs.appendFileSync(L + '/agy.log', s + '\\n');
let main = null, sid = null, stepOpen = false;
const update = (u) => out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: sid, update: u } });
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentInfo: { name: 'Antigravity ACP Server', version: '1.5.21' } } });
  else if (m.method === 'session/new') out({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'agy-busy-1' } });
  else if (m.method === 'session/resume') out({ jsonrpc: '2.0', id: m.id, result: { sessionId: m.params.sessionId } });
  else if (m.method === 'session/prompt') {
    const text = (m.params.prompt || []).map((p) => p.text || '').join('');
    if (text.includes('Reply with the JSON object only')) {
      out({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '{"action":"escalate","reason":"done"}' } } } });
      out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
      return;
    }
    if (main === null) {
      main = m.id; sid = m.params.sessionId;
      note('prompt ' + text.slice(0, 40));
      stepOpen = true;
      update({ sessionUpdate: 'tool_call', toolCallId: 'c1', name: 'run_command', title: 'echo hi', kind: 'execute', status: 'pending', rawInput: { CommandLine: 'echo hi' } });
      out({ jsonrpc: '2.0', id: 900, method: 'session/request_permission', params: { sessionId: sid, toolCall: { toolCallId: 'c1', name: 'run_command', kind: 'execute', rawInput: { CommandLine: 'echo hi' } }, options: [{ optionId: 'once', kind: 'allow_once', name: 'Allow' }, { optionId: 'no', kind: 'reject_once', name: 'Reject' }] } });
      fs.writeFileSync(L + '/asked', '1');
      return;
    }
    if (stepOpen) {
      note('refused ' + text);
      out({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: "Can't add this prompt to session " + sid + ": the running prompt is waiting for a permission or question answer; answer it or send session/cancel, then send this prompt again" } });
      // The step ends a moment later.
      setTimeout(() => {
        stepOpen = false;
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', rawOutput: { output: 'hi' } });
      }, 100);
      return;
    }
    note('steered ' + text);
    out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done, and I read: ' + text } });
    out({ jsonrpc: '2.0', id: main, result: { stopReason: 'end_turn' } });
  } else if (m.id === 900) note('permission ' + JSON.stringify(m.result));
  else if (m.method === 'session/close' || m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} });
});
`,
);

fs.writeFileSync(
  path.join(dir, 'taskdesk-as'),
  `#!/bin/bash
L='${log}'
cmd=$1; shift
[ "$cmd" = stop ] && exit 0
user=$1 mode=$2 unit=$3; shift 3
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done
[ "$1" = -- ] && shift
[ "$mode" = pty ] && exec bash "$@"
[ "$mode" = agy ] || exit 1
FAKE_LOG=$L exec '${process.execPath}' '${fakeAgy}'
`,
  { mode: 0o755 },
);
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string) => ({
  id,
  name,
  logins: [`${id}@example.com`],
  linuxUser: `td-${id}`,
  admin: true,
  git: { name, email: `${id}@example.com` },
  gateway: { port: 1 },
  accountOrder: [],
  allowAgentWake: 'notify',
});
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(
  path.join(data, 'providers.json'),
  JSON.stringify([
    { id: 'antigravity', kind: 'antigravity', name: 'Google Antigravity', models: [] },
    { id: 'antigravity-2', kind: 'antigravity', name: 'Google Antigravity 2', models: [] },
  ]),
);

const store = await import('./store.ts');
const { send, stop } = await import('./runner.ts');
import { until } from './testuntil.ts';

process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

test('a steer agy refuses while it waits for a permission answer goes again after the step, no provider failure', { timeout: 30_000 }, async () => {
  const t = store.createTask({ prompt: 'busy steer', cwd: work, model: '', provider: 'antigravity', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  store.updateTask(t.id, { sessionId: 'agy-busy-1', sessionProvider: 'antigravity' });
  const agyLog = () => (fs.existsSync(path.join(log, 'agy.log')) ? fs.readFileSync(path.join(log, 'agy.log'), 'utf8') : '');

  void send(t.id, 'run the command', 'continue', 'person', undefined, { person: 'sam' });
  await until('agy asked for permission', () => fs.existsSync(path.join(log, 'asked')));
  await send(t.id, 'also tell me when the decisions are ready', 'continue', 'person', undefined, { person: 'sam' });

  await until('the turn ended', () => {
    const task = store.getTask(t.id);
    return !task?.busy && store.getEvents(t.id).some((e) => e.kind === 'assistant' && e.text.includes('I read:'));
  });
  const lines = agyLog();
  assert.match(lines, /permission .*"optionId":"once"/);
  // agy refused it during the step and got the same message after it.
  assert.match(lines, /refused also tell me when the decisions are ready/);
  assert.match(lines, /steered also tell me when the decisions are ready/);
  assert.ok(store.getEvents(t.id).some((e) => e.kind === 'assistant' && e.text.includes('I read: also tell me when the decisions are ready')));
  // No provider failure: no move, no wait for another subscription, no error card.
  const task = store.getTask(t.id)!;
  assert.equal(task.provider ?? 'antigravity', 'antigravity');
  assert.notEqual(task.pending, 'limit');
  assert.notEqual(task.pending, 'error');
  assert.ok(!store.getEvents(t.id).some((e) => (e.kind === 'status' || e.kind === 'error') && /could not finish the turn|Can't add this prompt/.test(e.text ?? '')));
  // The message counts as read: not queued, nothing left for a next turn.
  const ev = store.getEvents(t.id).find((e) => e.kind === 'user' && e.text === 'also tell me when the decisions are ready') as { queued?: boolean } | undefined;
  assert.ok(ev);
  assert.notEqual(ev.queued, true);
  assert.equal(task.unread?.length ?? 0, 0);
  stop(t.id);
});
