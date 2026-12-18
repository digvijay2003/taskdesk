// The phone list with `?delta=1` (mobile.ts, routes/router.ts jsonListBy): through the phone listener, with the
// phone's token, a poll with the ETag of the list the phone has gets only the tasks that changed and the ids that
// left; put together with that list it is the whole list the server sends now.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mobilelistdelta-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
after(() => {
  store.flushTasks(); // written before the folder goes
  fs.rmSync(dir, { recursive: true, force: true });
});

const { mobileHandler, mobileToken } = await import('./mobile.ts');
const store = await import('./store.ts');

type Item = { id: string; title: string; status: string };

test('the phone list: only what changed since the ETag the phone sends, the whole list without it', async () => {
  const a = store.createTask({ prompt: 'one', cwd: dir, model: '' });
  const b = store.createTask({ prompt: 'two', cwd: dir, model: '' });
  const c = store.createTask({ prompt: 'three', cwd: dir, model: '' });
  const more = Array.from({ length: 8 }, (_, i) => store.createTask({ prompt: `more ${i}`, cwd: dir, model: '' }));
  for (const t of [a, b, c, ...more]) store.updateTask(t.id, { status: 'input' });
  const server = http.createServer(mobileHandler(async () => {}, () => {}, async (_req, ctx) => ctx));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const get = async (q: string, etag?: string) => {
    const r = await fetch(`${base}/api/tasks?archived=none${q}`, { headers: { authorization: `Bearer ${mobileToken()}`, ...(etag ? { 'if-none-match': etag } : {}) } });
    return { status: r.status, etag: r.headers.get('etag') ?? '', body: r.status === 304 ? null : ((await r.json()) as Item[] | { changed: Item[]; gone: string[] }) };
  };
  try {
    const first = await get('&delta=1');
    const have = first.body as Item[];
    assert.deepEqual(new Set(have.map((t) => t.id)), new Set([a.id, b.id, c.id, ...more.map((t) => t.id)]));
    assert.equal((await get('&delta=1', first.etag)).status, 304);

    store.updateTask(b.id, { title: 'Renamed' });
    store.updateTask(a.id, { status: 'archived', archivedAt: Date.now() }); // shown a while longer: changed, not gone
    store.deleteTask(c.id);
    const added = store.createTask({ prompt: 'four', cwd: dir, model: '' });
    store.updateTask(added.id, { status: 'input' });
    const d = await get('&delta=1', first.etag);
    assert.equal(d.status, 200);
    const delta = d.body as { changed: Item[]; gone: string[] };
    assert.deepEqual(new Set(delta.changed.map((t) => `${t.id}:${t.title}:${t.status}`)), new Set([`${a.id}:${a.title}:archived`, `${b.id}:Renamed:input`, `${added.id}:${added.title}:input`]));
    assert.deepEqual(delta.gone, [c.id]);

    const whole = await get('');
    assert.equal(d.etag, whole.etag);
    // The apps' rule (iPhone Store.applying, Android TaskListMerge.applying): changed ones in place, new ones first,
    // gone ones out. The screens sort the list, so it is the server's list as a set of tasks.
    const kept = have.filter((t) => !delta.gone.includes(t.id)).map((t) => delta.changed.find((x) => x.id === t.id) ?? t);
    const applied = [...delta.changed.filter((x) => !have.some((t) => t.id === x.id)), ...kept];
    const byId = (l: Item[]) => [...l].sort((x, y) => x.id.localeCompare(y.id));
    assert.deepEqual(byId(applied), byId(whole.body as Item[]), 'the phone list with the changes is the list the server sends now');

    // The iPhone asks the compact list (`for=phone`, tasklist.ts phoneTask): its own ETags, deltas the same way.
    const compact = await get('&for=phone&delta=1');
    assert.ok(Array.isArray(compact.body));
    assert.notEqual(compact.etag, whole.etag);
    assert.equal((await get('&for=phone&delta=1', compact.etag)).status, 304);
    store.updateTask(b.id, { title: 'Renamed again' });
    const cd = await get('&for=phone&delta=1', compact.etag);
    assert.deepEqual((cd.body as { changed: Item[] }).changed.map((t) => `${t.id}:${t.title}`), [`${b.id}:Renamed again`]);
  } finally {
    server.close();
  }
});
