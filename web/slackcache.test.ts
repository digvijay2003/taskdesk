// The page's cache of Slack views (slackcache.ts): one read per conversation at a time, a kept view shows again, a
// new message reads again, read-ahead skips what is kept or being read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from './api.ts';
import { cachedSlack, loadSlack, patchSlack, prefetchSlack, viewKey } from './slackcache.ts';

test('slackcache: a kept view shows again, one read at a time, new messages read again, read-ahead', async () => {
  const asked: string[] = [];
  let fail = false;
  (api as { inboxSlack: unknown }).inboxSlack = async (id: string) => {
    asked.push(id);
    await new Promise((r) => setTimeout(r, 5));
    return fail ? { ok: false, error: 'x' } : { ok: true, me: 'UME', messages: [{ id: `m-${asked.length}` }] };
  };
  const a = { id: 'a', messages: [{ id: '1' }], count: 3 };
  assert.equal(viewKey(a), '3|1');
  assert.equal(viewKey({ id: 'a', messages: [{ id: '0' }, { id: '1' }, { id: '1' }] }), '3|1', 'a whole thread gives the same key as its brief');
  assert.equal(cachedSlack('a'), null);
  const [x, y] = await Promise.all([loadSlack(a), loadSlack(a)]);
  assert.equal(asked.length, 1, 'one read for both');
  assert.equal(x, y);
  assert.equal(cachedSlack('a')?.view, x);
  assert.equal(cachedSlack('a')?.fresh(a), true);
  await loadSlack(a);
  assert.equal(asked.length, 1, 'kept: no read');
  const a2 = { ...a, messages: [{ id: '2' }], count: 4 };
  assert.equal(cachedSlack('a')?.fresh(a2), false, 'a new message: stale, still shown');
  await loadSlack(a2);
  assert.equal(asked.length, 2);
  patchSlack('a', (v) => ({ ...v, me: 'patched' }));
  assert.equal(cachedSlack('a')?.view.me, 'patched');
  prefetchSlack([a2, { id: 'b', messages: [{ id: '1' }] }, { id: 'c', messages: [{ id: '1' }] }], 1);
  assert.deepEqual(asked.slice(2), ['b'], 'skips the kept one, at most one');
  fail = true;
  assert.equal(await loadSlack({ id: 'd', messages: [{ id: '1' }] }), null);
  assert.equal(cachedSlack('d'), null, 'a failed read keeps nothing');
});

test('a changed thread reads immediately and an older response cannot replace its cache', async (t) => {
  const replies: (() => void)[] = [];
  t.mock.method(api, 'inboxSlack', () => new Promise((resolve) => {
    const id = String(replies.length + 1);
    replies.push(() => resolve({ ok: true, messages: [{ id }] }));
  }));
  const old = { id: 'race', messages: [{ id: '1' }] };
  const latest = { id: old.id, messages: [{ id: '2' }] };
  const prefetch = loadSlack(old);
  const current = loadSlack(latest);
  assert.equal(loadSlack(latest), current);
  assert.equal(replies.length, 2);
  replies[1]();
  const view = await current;
  replies[0]();
  await prefetch;
  assert.equal(cachedSlack(old.id)?.view, view);
  assert.equal(cachedSlack(old.id)?.fresh(latest), true);
});
