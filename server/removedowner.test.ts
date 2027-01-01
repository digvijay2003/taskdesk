// The chats of a person who is no longer on the server stay (removeperson.ts). The service's clock goes over all chats
// and must pass over theirs: one that waited at a Claude limit ended the service at every start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-removedowner-'));
Object.assign(process.env, {
  HOME: dir,
  USERPROFILE: dir,
  TASKDESK_DATA: dir,
  TASKDESK_MODE: 'server',
  TASKDESK_MOBILE: '0',
  TASKDESK_CLAUDE: path.join(dir, 'no-claude'),
  TASKDESK_ACCOUNT_USAGE: 'off',
  // A Claude account of the server with room, so chats that wait at a Claude limit may go on.
  TASKDESK_ACCOUNT_TEST_TOKEN: 'not-a-real-token',
  TASKDESK_ACCOUNT_TEST_EMAIL: 'team@example.com',
  TASKDESK_ACCOUNT_TEST_SHARED: '*',
});
// Only Ana is on the server: Bob was removed.
const ana = { id: 'ana', name: 'ana', linuxUser: 'td-ana', admin: true, git: { name: 'ana', email: 'ana@example.com' }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' };
fs.writeFileSync(path.join(dir, 'people.json'), JSON.stringify({ people: [ana] }));

const store = await import('./store.ts');
const { resumeOnServerAccount, startTimers } = await import('./runner.ts');
const { leaveGoneOwners } = await import('./removeperson.ts');
const { reloadPeople } = await import('./people.ts');

test("a chat of someone taken out of people.json by hand that waits at a Claude limit: it leaves them at the start", () => {
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  store.updateTask(bobs, { status: 'input', pending: 'limit', limitResetsAt: Date.now() + 9e6 } as never);
  assert.equal(leaveGoneOwners(), 1);
  assert.doesNotThrow(() => resumeOnServerAccount());
  assert.deepEqual([store.getTask(bobs)!.pending, store.getTask(bobs)!.limitResetsAt], ['stopped', null]);
  assert.equal(leaveGoneOwners(), 0);
});

test('someone taken out of people.json while the service runs: their chat in Working stops once the file is read again', () => {
  const cid = { ...ana, id: 'cid', name: 'cid', linuxUser: 'td-cid', admin: false, gateway: { port: 7401 } };
  fs.writeFileSync(path.join(dir, 'people.json'), JSON.stringify({ people: [ana, cid] }));
  reloadPeople();
  const cids = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'cid' }).id;
  store.updateTask(cids, { status: 'working', sessionId: 's1' } as never);
  fs.writeFileSync(path.join(dir, 'people.json'), JSON.stringify({ people: [ana] }));
  reloadPeople();
  const t = store.getTask(cids)!;
  assert.deepEqual([t.status, t.pending, t.sessionId ?? null], ['input', 'stopped', null]);
});

test('a turn of a removed person the service lost at a restart (busy without a run) stops and is never resumed', () => {
  const lost = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'dan' }).id;
  store.updateTask(lost, { status: 'working', busy: true, sessionId: 's2' } as never);
  assert.equal(leaveGoneOwners(), 1);
  const t = store.getTask(lost)!;
  assert.deepEqual([t.status, t.pending, !!t.busy], ['input', 'stopped', false]);
  assert.equal(leaveGoneOwners(), 0);
});

test("a removed person's chat in Needs you: the smart order clock still goes on for the others", async (t) => {
  const bobs = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'bob' }).id;
  store.updateTask(bobs, { status: 'input', pending: 'reply' } as never);
  // Ana's smart order is off: the clock clears her old rank, once it gets past Bob.
  const anas = store.createTask({ prompt: 'y', cwd: dir, model: 'opus', owner: 'ana' }).id;
  store.updateTask(anas, { status: 'input', pending: 'reply', rank: 3 } as never);
  const thrown: string[] = [];
  const onRej = (e: unknown) => thrown.push((e as Error).message);
  process.on('unhandledRejection', onRej);
  t.after(() => process.off('unhandledRejection', onRej));
  t.mock.timers.enable({ apis: ['setInterval'] });
  startTimers();
  t.mock.timers.tick(120_000);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(thrown, []);
  assert.equal(store.getTask(anas)!.rank ?? null, null);
});
