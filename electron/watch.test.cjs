// The watchers of the other saved servers (watch.cjs): the "needs you" rule against the shared view cases, what is new,
// the backoff, the words, and one watcher against a fake server (ETag, first read only remembers).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const W = require('./watch.cjs');

const NOW = 1_800_000_000_000;
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'web', 'view.cases.json'), 'utf8'));
const taskOf = ({ remindIn, workflow, bot, ...t }) => ({
  ...t,
  ...(bot ? { bot: {} } : {}),
  remindAt: remindIn === undefined ? null : NOW + remindIn * 1000,
  workflow: workflow ? { jobs: [{ id: 'j' }] } : null,
});
for (const c of cases) test(`view: ${c.name}`, () => assert.equal(W.viewOf(taskOf(c.task), NOW) === 'input', c.view === 'input'));

test('needing: the badge rule (quiet care task, the person in a shared server)', () => {
  const tasks = [
    { id: 'a', status: 'input', busy: false, pending: 'ask', asking: true, owner: 'td-alice' },
    { id: 'b', status: 'input', busy: false, pending: 'done', owner: 'td-bob' },
    { id: 'c', status: 'input', busy: false, pending: 'done', quiet: true },
    { id: 'd', status: 'working', busy: true, pending: null },
    { id: 'e', status: 'input', busy: false, pending: 'error', owner: 'td-bob', bot: { manager: 'td-alice' } },
  ];
  assert.deepEqual(W.needing(tasks, null, NOW).map((t) => t.id), ['a', 'b', 'e']);
  assert.deepEqual(W.needing(tasks, 'td-alice', NOW).map((t) => t.id), ['a', 'e']);
  assert.deepEqual(W.needing('nope', null), []);
});

test('freshOf: the first read only remembers', () => {
  const one = W.freshOf(null, [{ id: 'a' }]);
  assert.deepEqual(one.fresh, []);
  const two = W.freshOf(one.ids, [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual(two.fresh.map((t) => t.id), ['b']);
});

test('nextDelay: a minute, doubled after failures, at most 15 minutes', () => {
  assert.equal(W.nextDelay(0), 60_000);
  assert.equal(W.nextDelay(1), 120_000);
  assert.equal(W.nextDelay(3), 480_000);
  assert.equal(W.nextDelay(9), 900_000);
});

test('notifyText: the server, the task and what it waits for', () => {
  assert.deepEqual(W.notifyText('Office', [{ id: 'a', title: 'Fix the build', pending: 'ask', asking: true }]), { title: 'Office: Fix the build', body: 'Has a question' });
  assert.deepEqual(W.notifyText('Office', [{ id: 'a', title: 'X', pending: 'done' }, { id: 'b' }, { id: 'c' }]).body, 'Is done (+2 more)');
});

test('watchPlan: every saved server but the current; this computer only beside a server and with its window closed', () => {
  const list = [{ id: 'local' }, { id: 'https://a.example.com' }, { id: 'net:192.0.2.10' }];
  assert.deepEqual(W.watchPlan(list, 'https://a.example.com').map((e) => e.id), ['net:192.0.2.10']);
  assert.deepEqual(W.watchPlan(list, 'https://a.example.com', { localRuns: true }).map((e) => e.id), ['local', 'net:192.0.2.10']);
  assert.deepEqual(W.watchPlan(list, 'https://a.example.com', { localRuns: true, privateOpen: true }).map((e) => e.id), ['net:192.0.2.10']);
});

test('pendingOpen and withTask: only for that server, fresh, and a plain id', () => {
  const at = NOW - 10_000;
  assert.equal(W.pendingOpen({ server: 's', task: 't1', at }, 's', NOW), 't1');
  assert.equal(W.pendingOpen({ server: 's', task: 't1', at }, 'other', NOW), null);
  assert.equal(W.pendingOpen({ server: 's', task: 't1', at: NOW - 600_000 }, 's', NOW), null);
  assert.equal(W.pendingOpen({ server: 's', task: '../x?y', at }, 's', NOW), null);
  assert.equal(W.withTask('https://a.example.com', 't1'), 'https://a.example.com/?task=t1');
  assert.equal(W.withTask('http://127.0.0.1:41234/?taskdesk-net=s', 't1'), 'http://127.0.0.1:41234/?taskdesk-net=s&task=t1');
  assert.equal(W.withTask('https://a.example.com', null), 'https://a.example.com');
});

test('createWatcher: reads with the headers, sends the ETag, reports counts and new tasks', async () => {
  const calls = [];
  let list = [{ id: 'a', title: 'A', status: 'input', busy: false, pending: 'done' }];
  const fetchImpl = async (u, o) => {
    calls.push([u, o.headers]);
    if (u.endsWith('/api/me')) return { ok: true, status: 200, json: async () => ({ person: null, multiplayer: false }) };
    if (o.headers['if-none-match'] === 'v2') return { ok: false, status: 304, headers: new Headers() };
    return { ok: true, status: 200, json: async () => list, headers: new Headers({ etag: list.length > 1 ? 'v2' : 'v1' }) };
  };
  const reads = [];
  const timers = [];
  const w = W.createWatcher({ base: 'https://a.example.com', headers: { 'X-Taskdesk-Net': 's' }, fetchImpl, onRead: (r) => reads.push(r), setTimer: (fn) => (timers.push(fn), timers.length), clearTimer: () => {} });
  w.start();
  await timers.shift()();
  list = [...list, { id: 'b', title: 'B', status: 'input', busy: false, pending: 'ask', asking: true }];
  await timers.shift()();
  await timers.shift()();
  w.stop();
  assert.deepEqual(reads.map((r) => [r.count, r.fresh.map((t) => t.id)]), [[1, []], [2, ['b']], [2, []]]);
  assert.equal(calls[0][1]['X-Taskdesk-Net'], 's');
  assert.equal(calls[0][1]['x-taskdesk'], '1');
  assert.equal(calls.filter((c) => c[0].endsWith('/api/me')).length, 1);
  assert.equal(calls.at(-1)[1]['if-none-match'], 'v2');
});
