// A scheduled chat on the person's own computer (the "my computer" place, macplace.ts): its gate runs on that computer
// through the channel (macagent.ts ↔ macchannel.ts), in the chat's folder there, where the agent wrote and tried it,
// not on the server (#4657). While the computer is offline, no run starts and no check counts.
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// The computer's own name, as the network login names it (else the channel refuses it as another person's).
mock.method(os, 'hostname', () => 'anns-mac');

const dir = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'td-gatecomputer-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'homes');
process.env.TASKDESK_MAC_FAILOVER = '0';
process.env.TASKDESK_MAC_GUARD_FILE = path.join(dir, 'mac-guard.json');
// The computer runs commands in the person's login shell (`$SHELL -lc`, macagent.ts); this one skips the profile.
fs.writeFileSync(path.join(dir, 'sh'), '#!/bin/sh\n[ "$1" = "-lc" ] && shift\nexec /bin/sh -c "$@"\n', { mode: 0o755 });
process.env.SHELL = path.join(dir, 'sh');
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [{ id: 'ann', name: 'Ann', linuxUser: 'td-ann', admin: true, git: { name: 'ann', email: 'ann@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' }] }));

const sock = path.join(dir, 'serve.sock');
process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;
const agent = await import('./macagent.ts');
const mc = await import('./macchannel.ts');
await import('./macplace.ts');
const { macGrantsOf } = await import('./macguard.ts');
const mac = await import('./macguardmac.ts');
const store = await import('./store.ts');
const { gated } = await import('./runner.ts');
const { runGate } = await import('./schedgate.ts');

mc.setWhois(async () => ({ node: { id: 'nMac', name: 'anns-mac' }, os: 'macOS', login: 'ann@taskdesk.invalid' }));
const { markSocketConn } = await import('./routes/router.ts');
const server = http.createServer((_q, r) => r.end());
server.on('connection', markSocketConn);
server.on('upgrade', (req, socket, head) => {
  req.headers['x-forwarded-for'] = '100.64.0.201';
  void mc.handleMacUpgrade(req, socket, head, { person: 'ann', actor: { kind: 'person', person: 'ann' } });
});
await new Promise<void>((r) => server.listen(sock, r));
after(() => {
  agent.stopMacAgent();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

// The chat's folder on the server (Ann's home there) and the computer's copy: the same path below its home.
const serverCwd = path.join(dir, 'homes', 'td-ann', 'models');
const there = path.join(dir, 'models');
fs.mkdirSync(serverCwd, { recursive: true });
fs.mkdirSync(path.join(there, 'out'), { recursive: true });
const gate = 'test -f out/done.flag && cat out/done.flag && echo "job=$TASKDESK_JOB in $PWD"';
const job = { id: 'watch01', cron: '*/10 * * * *', prompt: 'Tell me the result of the training run.', gate, fresh: true, nextRunAt: Date.now() };
let taskId = '';

/** One tick's gate: what started (the run's note) and how often the gate ran on the server. */
async function tick() {
  const launched: string[] = [];
  let here = 0;
  await gated(store.getTask(taskId)!, job, async (...a: Parameters<typeof runGate>) => (here++, runGate(...a)), (_id, _job, note) => void launched.push(note));
  const j = store.getTask(taskId)!.workflow!.jobs[0];
  return { launched, here, skips: j.skips ?? 0, checked: j.lastCheckAt ?? null };
}

test('pair the computer', async () => {
  agent.startMacAgent();
  await until('pending', () => agent.macAgentStatus().state === 'waiting-for-ok');
  mc.answerPairing('ann', true);
  await until('connected with spawn', () => mc.macCanSpawn('ann'));
  const t = store.createTask({ prompt: 'Train the model on my computer and tell me when it is done', cwd: serverCwd, model: 'sonnet', place: 'my-mac', owner: 'ann', createdBy: { kind: 'person', person: 'ann' } } as Parameters<typeof store.createTask>[0]);
  taskId = t.id;
  store.updateTask(taskId, { busy: false, status: 'input', pending: 'reply', workflow: { jobs: [job] } });
});

test('the gate of a chat on the person\'s computer runs there, in the chat\'s folder there', async () => {
  // Not done yet on the computer: the gate there says no (exit 1).
  const quiet = await tick();
  assert.deepEqual([quiet.launched.length, quiet.here, quiet.skips], [0, 0, 1]);
  assert.ok(quiet.checked);

  fs.writeFileSync(path.join(there, 'out', 'done.flag'), 'loss 0.031\n');
  const done = await tick();
  assert.equal(done.launched.length, 1);
  assert.equal(done.here, 0);
  assert.match(done.launched[0], /loss 0\.031/);
  assert.ok(done.launched[0].includes(`job=watch01 in ${there}`), done.launched[0]);
});

test('while nobody has approved the gate on the Computer guard no run starts and no check counts', async (t) => {
  // The computer says in its hello that the guard is on.
  agent.stopMacAgent();
  mac._setConfirm(async () => true);
  assert.equal((await mac.setGuardHere(true)).ok, true);
  mac._setConfirm(null);
  agent.startMacAgent();
  await until('the guard is on', () => !!mc.macGuardOf('ann')?.on);
  const before = store.getTask(taskId)!.workflow!.jobs[0];
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = tick();
  assert.equal(macGrantsOf('ann')[0]?.state, 'pending');
  t.mock.timers.tick(60_000);
  const r = await run;
  assert.deepEqual([r.launched.length, r.here, r.skips, r.checked], [0, 0, before.skips ?? 0, before.lastCheckAt ?? null]);
});

test('while the computer is offline no run starts and no check counts', async () => {
  agent.stopMacAgent();
  await until('the computer is offline', () => !mc.macStatus('ann').online);
  const before = store.getTask(taskId)!.workflow!.jobs[0];
  const r = await tick();
  assert.deepEqual([r.launched.length, r.here, r.skips, r.checked], [0, 0, before.skips ?? 0, before.lastCheckAt ?? null]);
});
