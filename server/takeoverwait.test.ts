// Handover (handover.ts) of a task that waits for its owner's computer (the "my-mac" place of a Taskdesk server, runner.ts
// waitForMac: Working with macWait). The move ends that wait, so the task comes to the new owner's Needs you instead of
// hanging in Working, and a restart never sends its first prompt again (#3722).
//
// Real: Ann's turns on her computer place (it is offline, so each fails and settleTurn calls waitForMac), the offer and
// the take, afterTurn -> afterTurnHandover -> moveTask. Set as state: the session of the task's earlier turns on her
// computer. The end of the grace is macFailover with TASKDESK_MAC_GRACE_MS=0 (as runner.test.ts does), the restart is
// recover() in this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';
import type { Task } from './store.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-takeoverwait-'));
const data = path.join(dir, 'data');
const home = path.join(dir, 'home');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
for (const u of ['td-ann', 'td-bob']) fs.mkdirSync(path.join(home, u, 'Source'), { recursive: true });
for (const k of ['GH_TOKEN', 'ANTHROPIC_API_KEY', 'CODEX_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) delete process.env[k];
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = home;
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_ACCOUNT_TEST_TOKEN = 'tok-test-123';
process.env.TASKDESK_ACCOUNT_TEST_EMAIL = 'team@example.com';
process.env.TASKDESK_ACCOUNT_TEST_SHARED = '*';
// A long grace: the task waits for the computer until a test ends the grace itself (graceOver).
const GRACE = '600000';
process.env.TASKDESK_MAC_GRACE_MS = GRACE;
// sudo and the run-as wrapper, faked: a session on the server fails at once (no Claude Code here).
fs.writeFileSync(path.join(dir, 'sudo'), '#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n', { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'taskdesk-as'), '#!/bin/bash\n[ "$1" = start ] || exit 0\necho "no claude here" >&2\nexit 1\n', { mode: 0o755 });
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));
// Ann's computer is paired but not connected (it went offline), as in runner.test.ts.
fs.writeFileSync(path.join(data, 'mac.json'), JSON.stringify({ macs: { ann: { id: 'n-ann', name: "Ann's computer", pairedAt: 1 } }, pending: {} }));

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { takeHandover } = await import('./handover.ts');
const { send, macFailover, isRunning, recover } = await import('./runner.ts');
const { MAC_PLACE } = await import('./macplace.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const offerToBob = async (id: string) => assert.equal((await callApi(ctx('ann'), 'POST', `/api/tasks/${id}/handover`, { to: 'bob' })).status, 200);

/** A task of Ann's on her computer, with a session there from its earlier turns. */
function onAnnsComputer(prompt: string) {
  const t = store.createTask({ prompt, cwd: path.join(home, 'td-ann', 'Source'), model: 'opus', owner: 'ann', createdBy: { kind: 'person', person: 'ann' }, place: MAC_PLACE });
  store.updateTask(t.id, { sessionId: 'session-on-anns-computer', status: 'input', pending: 'done' });
  return t;
}
/** Ann's next message: a turn on her computer, which is offline, so the turn waits for it (waitForMac). */
const annGoesOn = (id: string) => send(id, 'Go on with the next step', 'continue', 'person', undefined, { person: 'ann' });
/** The grace is over: the call of the failover timer that waitForMac armed, made at once. */
function graceOver(id: string) {
  process.env.TASKDESK_MAC_GRACE_MS = '0';
  try {
    macFailover(id);
  } finally {
    process.env.TASKDESK_MAC_GRACE_MS = GRACE;
  }
}
const userRows = (id: string) => store.getEvents(id).filter((e) => e.kind === 'user').length;

/** Moved to Bob, under his Needs you with a line on Ann's computer; the end of the grace starts nothing as Bob. */
function waitsForBob(id: string) {
  const t = store.getTask(id)!;
  assert.deepEqual({ owner: t.owner, status: t.status, pending: t.pending, macWait: !!t.macWait, place: t.place ?? null }, { owner: 'bob', status: 'input', pending: 'stopped', macWait: false, place: null });
  assert.ok(store.getEvents(id).some((e) => e.kind === 'status' && e.text.includes('Ann’s computer to connect again')), 'the chat says why it stopped');
  const users = userRows(id);
  graceOver(id);
  assert.equal(isRunning(id), false, 'no turn starts as Bob by itself');
  assert.equal(userRows(id), users);
  assert.equal(store.getTask(id)!.status, 'input');
}

test('taken over while its turn runs, and the computer drops at the end of that turn: Needs you for the new owner', async () => {
  const x = onAnnsComputer('Draft the release notes');
  await offerToBob(x.id);
  // Bob takes it the moment the turn marks the task busy, so the click lands inside the turn.
  let took: { waits?: boolean } | undefined;
  let taking = false;
  const off = store.onChange((m) => {
    const t = (m as { type?: string; task?: Task }).task;
    if (taking || (m as { type?: string }).type !== 'task' || t?.id !== x.id || !t.busy) return;
    taking = true;
    took = takeHandover(ctx('bob'), t) as { waits?: boolean };
  });
  await annGoesOn(x.id);
  off();
  assert.equal(took?.waits, true, 'Bob took it while the turn ran');
  await until('the turn ended and the task went to Bob', () => !isRunning(x.id) && !store.getTask(x.id)!.busy && store.getTask(x.id)!.owner === 'bob');
  waitsForBob(x.id);
});

test('taken over while it waits for the computer: Needs you for the new owner', async () => {
  const x = onAnnsComputer('Update the API docs');
  await annGoesOn(x.id);
  const w = store.getTask(x.id)!;
  assert.deepEqual({ status: w.status, macWait: !!w.macWait, running: isRunning(x.id) }, { status: 'working', macWait: true, running: false }, 'it waits for the computer');
  await offerToBob(x.id);
  const took = await callApi(ctx('bob'), 'POST', `/api/tasks/${x.id}/take-bot`, {});
  assert.equal((took.body as { waits?: boolean }).waits, false, JSON.stringify(took.body));
  waitsForBob(x.id);
});

test('a restart does not send the first prompt of a moved task again', async () => {
  // As such a task was left before the fix: moved to Bob, Working, no session, no turn.
  const first = 'Write the migration guide';
  const y = onAnnsComputer(first);
  store.updateTask(y.id, { owner: 'bob', ownerFrom: { person: 'ann', cwd: y.cwd }, place: undefined, sessionId: null, status: 'working', pending: null });
  recover();
  const t = store.getTask(y.id)!;
  assert.deepEqual({ status: t.status, pending: t.pending, running: isRunning(y.id) }, { status: 'input', pending: 'stopped', running: false });
  assert.ok(!store.getEvents(y.id).some((e) => e.kind === 'user' && e.text === first), 'the first prompt did not go again');
});
