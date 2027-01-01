// Removing a person (removeperson.ts) takes them off other people's chats: their Bots ask the owner again, and a
// handover to them ends. Their own kept chats stay, with nothing in them due any more.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-removeperson-'));
fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
process.env.TASKDESK_DATA = dir;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, admin = false) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
const everyone = [person('max'), person('ana'), person('cid', true)];
const write = (people: object[]) => fs.writeFileSync(path.join(dir, 'people.json'), JSON.stringify({ people }));
write(everyone);

const store = await import('./store.ts');
const { reloadPeople } = await import('./people.ts');
const { removePerson } = await import('./removeperson.ts');
const { afterTurnHandover } = await import('./handover.ts');
const { callApi } = await import('./tools.ts');
const { needsPerson } = await import('../web/view.ts');
const as = (id: string) => ({ person: id, actor: { kind: 'person' as const, person: id } });

beforeEach(() => {
  write(everyone);
  reloadPeople();
});
const chat = () => store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'max' }).id;
function bot(over: object) {
  const id = chat();
  store.updateTask(id, { bot: { name: 'Credits', face: 'C', job: 'Get credits.', budget: 0, level: 3, dir: '~/c', since: 1, metric: null, spends: [], ...over } as never });
  return id;
}

test('the manager is removed: the Bot asks its owner, and the owner can save Bot settings', async () => {
  const id = bot({ team: ['ana'], manager: 'ana' });
  assert.equal((await removePerson('ana')).ok, true);
  assert.equal(needsPerson(store.getTask(id)!, 'max'), true);
  const r = await callApi(as('max'), 'POST', `/api/tasks/${id}/bot`, { name: 'New name' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('the rest of the team and who it asks stay', async () => {
  const id = bot({ team: ['ana', 'cid'], manager: 'ana', notify: 'team' });
  await removePerson('ana');
  const b = store.getTask(id)!.bot!;
  assert.deepEqual([b.team, b.manager, b.notify], [['cid'], undefined, 'team']);
});

test('a handover to them ends, accepted or not', async () => {
  const offered = bot({ team: ['ana'] });
  assert.equal((await callApi(as('max'), 'POST', `/api/tasks/${offered}/bot`, { owner: 'ana' })).status, 200);
  const accepted = chat();
  assert.equal((await callApi(as('max'), 'POST', `/api/tasks/${accepted}/handover`, { to: 'ana' })).status, 200);
  store.updateTask(accepted, { busy: true });
  assert.equal((await callApi(as('ana'), 'POST', `/api/tasks/${accepted}/take-bot`, {})).status, 200);
  await removePerson('ana');
  store.updateTask(accepted, { busy: false });
  afterTurnHandover(accepted);
  assert.deepEqual([offered, accepted].map((id) => [store.getTask(id)!.owner, store.getTask(id)!.ownerOffer ?? null]), [['max', null], ['max', null]]);
});

test('their kept chats leave them as in a handover: nothing goes on by itself, queued Care repairs end', async () => {
  const { loadCare, saveCare } = await import('./care.ts');
  const id = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ana' }).id;
  const soon = Date.now() + 60_000;
  store.updateTask(id, { status: 'input', pending: 'limit', limitResetsAt: soon, remindAt: soon, remindThen: { reply: 'go on' }, macWait: soon, wakeups: { due: [{ reason: 'reset', at: soon }] } });
  saveCare('ana', { failures: [{ id: 'f1', at: 1, last: 1, count: 1, kind: 'run-failed', task: id, title: 'x', text: 'x', repair: { state: 'queued', at: 1 } }] as never, repairs: {} });
  assert.equal((await removePerson('ana')).ok, true);
  const t = store.getTask(id)!;
  assert.deepEqual([t.pending, t.limitResetsAt, t.remindThen, t.macWait, t.wakeups], ['stopped', null, null, null, null]);
  assert.equal(loadCare('ana').failures[0]?.repair?.state, 'dropped');
});
