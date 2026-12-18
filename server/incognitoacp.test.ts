// An incognito task on an ACP agent (provider kind `acp`, here Kiro; incognito.ts): the turn starts in the task's box
// through the wrapper's mode incognito with `--engine acp-kiro`, in /home/user, with no connectors, no taskdesk tools
// and none of Dreamshift's instructions: the agent reads the person's words only. A wrapper without `--engine` says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-incognito-acp-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
for (const d of [data, log, path.join(log, 'td-sam')]) fs.mkdirSync(d);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';

fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });

// A fake ACP agent: logs session/new's params and every prompt.
const fakeAgent = path.join(dir, 'fake-agent.mjs');
fs.writeFileSync(
  fakeAgent,
  `import fs from 'node:fs';
import readline from 'node:readline';
const L = process.env.FAKE_LOG;
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (m.method === 'session/new') {
    fs.appendFileSync(L + '/sessions', JSON.stringify(m.params) + '\\n');
    out({ jsonrpc: '2.0', id: m.id, result: { sessionId: 'kiro-box' } });
  } else if (m.method === 'session/prompt') {
    const text = (m.params.prompt || []).map((p) => p.text || '').join('');
    fs.appendFileSync(L + '/prompts', JSON.stringify(text) + '\\n');
    out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 'kiro-box', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Answered from the box.' } } } });
    out({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
  } else if (m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, result: {} });
});
`,
);
// A fake taskdesk-as with the incognito box (incognito-put) and its other agents (incognito-engines): logs each start.
const wrapper = (engines: boolean) => `#!/bin/bash
# incognito-put ${engines ? '(incognito-engines)' : ''}
L='${log}'
cmd=$1; shift
if [ "$cmd" != start ]; then echo "$cmd $*" >> "$L/calls"; exit 0; fi
echo "start $*" >> "$L/calls"
while [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done
FAKE_LOG=$L exec '${process.execPath}' '${fakeAgent}'
`;
fs.writeFileSync(path.join(dir, 'taskdesk-as'), wrapper(true), { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'taskdesk-as-old'), wrapper(false), { mode: 0o755 });
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: true, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([{ id: 'kiro', kind: 'acp', agent: 'kiro', name: 'Kiro', models: [''] }]));

const store = await import('./store.ts');
const { send } = await import('./runner.ts');
const { unitForTask } = await import('./runas.ts');
const { boxFor } = await import('./incognito.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const read = (f: string) => (fs.existsSync(path.join(log, f)) ? fs.readFileSync(path.join(log, f), 'utf8') : '');
const newTask = () => store.createTask({ prompt: 'fix it', cwd: path.join(log, 'td-sam'), model: '', provider: 'kiro', owner: 'sam', incognito: true, createdBy: { kind: 'person', person: 'sam' } } as Parameters<typeof store.createTask>[0]);

test("an incognito task on an ACP agent runs it in the task's box, with nothing of Dreamshift or the person", async () => {
  const t = newTask();
  await send(t.id, 'what is 2+2?', 'continue', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => e.kind === 'assistant' && e.text.includes('Answered from the box.')), 20_000, {
    detail: () => JSON.stringify(store.getEvents(t.id).map((e) => [e.kind, (e as { text?: string }).text?.slice(0, 200)])) + read('calls'),
  });
  const start = read('calls').split('\n').find((l) => l.startsWith('start '));
  assert.ok(start?.startsWith(`start td-sam incognito ${unitForTask(t.id)} --cwd /home/user --box ${boxFor(t.id)} --engine acp-kiro -- `), start);
  assert.doesNotMatch(start!, /--relay|--tmp|--secrets/);
  const sess = JSON.parse(read('sessions').trim()) as { cwd: string; mcpServers: unknown[] };
  assert.equal(sess.cwd, '/home/user');
  assert.deepEqual(sess.mcpServers, []);
  // The person's words only: no instructions, no name, no notes.
  assert.deepEqual(read('prompts').trim().split('\n').map((l) => JSON.parse(l)), ['what is 2+2?']);
});

test('a wrapper without other agents in the box: the turn says so, nothing starts', async () => {
  process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as-old');
  const before = read('calls');
  const t = newTask();
  await send(t.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
  await until('the turn ended', () => !store.getTask(t.id)?.busy && store.getEvents(t.id).some((e) => JSON.stringify(e).includes('cannot run Kiro in an incognito box yet')), 20_000, {
    detail: () => JSON.stringify(store.getEvents(t.id)),
  });
  assert.equal(read('calls').split('\n').filter((l) => l.startsWith('start ')).length, before.split('\n').filter((l) => l.startsWith('start ')).length);
  process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
});
