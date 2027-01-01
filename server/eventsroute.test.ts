// One events handler for the web and the phones (eventsroute.ts): the same pages and the same `since` deltas, each in
// its own shape, and the phones' fallbacks (the page in place of a reset or of a delta longer than their page).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-eventsroute-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { answerEvents } = await import('./eventsroute.ts');
const { slimEvents, mobileHandler, mobileToken } = await import('./mobile.ts');
const { withItems } = await import('../shared/items/chatitem.ts');

type Ev = { id: string; kind: string; text?: string; input?: unknown; item?: unknown };
type Answer = { events?: Ev[]; removed?: string[]; version?: string; reset?: boolean; older?: number; from?: string };

/** A server that answers like both routes: /web with the web's shape, /phone with the phone's. */
async function serve(t: { after: (fn: () => void) => void }) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const [, who, id] = url.pathname.split('/');
    void answerEvents(req, res, store.getTask(id)!, url.searchParams, who === 'web' ? { shape: withItems, tag: 'ev' } : { shape: slimEvents, tag: 'mev' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const port = (server.address() as { port: number }).port;
  return async (who: 'web' | 'phone', id: string, q: string, etag?: string) => {
    const r = await fetch(`http://127.0.0.1:${port}/${who}/${id}?${q}`, { headers: etag ? { 'if-none-match': etag } : {} });
    return { status: r.status, etag: r.headers.get('etag') ?? undefined, body: (r.status === 200 ? await r.json() : undefined) as Answer | undefined };
  };
}

const say = (id: string, text: string) => store.addEvent(id, { kind: 'assistant', text });
const step = { kind: 'tool' as const, name: 'Bash', summary: 'ls', input: JSON.stringify({ command: 'ls -la' }), output: 'x'.repeat(5000) };
const ids = (a?: Answer) => a?.events?.map((e) => e.id);

test('the web and the phones get the same delta, each in its own shape', async (t) => {
  const get = await serve(t);
  const task = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  for (let i = 0; i < 6; i++) say(task.id, `m${i}`);
  const page = await get('phone', task.id, 'folded=1&limit=4');
  const v = page.body?.version;
  assert.ok(v, 'a page carries the version a delta starts from');
  const evs = store.getEvents(task.id);
  store.patchEvent(task.id, evs[4].id, { text: 'changed' });
  store.patchEvent(task.id, evs[5].id, { hidden: 'rewound' });
  const tool = store.addEvent(task.id, step);
  say(task.id, 'new');
  const web = await get('web', task.id, `since=${v}`);
  const phone = await get('phone', task.id, `since=${v}&folded=1&limit=300`);
  assert.deepEqual(ids(phone.body), ids(web.body));
  assert.deepEqual(phone.body?.removed, [evs[5].id]);
  assert.deepEqual(web.body?.removed, [evs[5].id]);
  assert.equal(phone.body?.version, store.eventsVersion(task.id));
  assert.equal(phone.body?.older, undefined, 'a delta, not a page');
  // Each in its own shape: the phone's step goes without its input, the web's with it; both carry the typed item.
  const webTool = web.body?.events?.find((e) => e.id === tool.id);
  const phoneTool = phone.body?.events?.find((e) => e.id === tool.id);
  assert.ok(webTool && 'input' in webTool && webTool.item);
  assert.ok(phoneTool && !('input' in phoneTool) && phoneTool.item);
  // From the newest version: nothing changed.
  const none = await get('phone', task.id, `since=${phone.body?.version}&folded=1&limit=300`);
  assert.deepEqual([none.body?.events, none.body?.removed], [[], []]);
});

test('a version the server does not know: the web gets a reset, the phones their page at once', async (t) => {
  const get = await serve(t);
  const task = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  for (let i = 0; i < 5; i++) say(task.id, `m${i}`);
  const web = await get('web', task.id, 'since=zzzzzzzz.1');
  assert.equal(web.body?.reset, true);
  const phone = await get('phone', task.id, 'since=zzzzzzzz.1&folded=1&limit=3');
  assert.deepEqual([phone.body?.events?.map((e) => e.text), phone.body?.older], [['m2', 'm3', 'm4'], 2]);
  assert.equal(phone.body?.version, store.eventsVersion(task.id));
  // That page's ETag is not the one of the page asked without `since`: neither answers the other's 304.
  const plain = await get('phone', task.id, 'folded=1&limit=3');
  assert.notEqual(phone.etag, plain.etag);
  assert.equal((await get('phone', task.id, 'since=zzzzzzzz.1&folded=1&limit=3', plain.etag)).status, 200);
  assert.equal((await get('phone', task.id, 'since=zzzzzzzz.1&folded=1&limit=3', phone.etag)).status, 304);
});

test('a delta longer than the page: the page instead (a phone that was away long)', async (t) => {
  const get = await serve(t);
  const task = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  say(task.id, 'm0');
  const v = store.eventsVersion(task.id);
  for (let i = 1; i < 6; i++) say(task.id, `m${i}`);
  const phone = await get('phone', task.id, `since=${v}&limit=3`);
  assert.deepEqual([phone.body?.events?.map((e) => e.text), phone.body?.older, phone.body?.removed], [['m3', 'm4', 'm5'], 3, undefined]);
  // Within the page's size it is a delta.
  const small = await get('phone', task.id, `since=${v}&limit=5`);
  assert.deepEqual([small.body?.events?.map((e) => e.text), small.body?.removed], [['m1', 'm2', 'm3', 'm4', 'm5'], []]);
  // The web never sends `limit` with `since`: always the delta.
  assert.equal((await get('web', task.id, `since=${v}`)).body?.events?.length, 5);
});

test('pages and ETags are the same for both: an unchanged chat answers 304', async (t) => {
  const get = await serve(t);
  const task = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  for (let i = 0; i < 5; i++) say(task.id, `m${i}`);
  for (const q of ['folded=1&limit=3', 'limit=3', 'v=1', '']) {
    const web = await get('web', task.id, q);
    const phone = await get('phone', task.id, q);
    const list = (a?: Answer | Ev[]) => (Array.isArray(a) ? a : a?.events)?.map((e) => e.id);
    assert.deepEqual(list(phone.body), list(web.body), q);
    assert.notEqual(phone.etag, web.etag, 'each route its own ETag');
    assert.equal((await get('phone', task.id, q, phone.etag)).status, 304, q);
  }
});

test('the phone listener answers `since` (mobile.ts uses the shared handler)', async (t) => {
  const task = store.createTask({ prompt: 'p', cwd: dir, model: 'm' });
  for (let i = 0; i < 4; i++) say(task.id, `m${i}`);
  const server = http.createServer(mobileHandler(async () => {}, () => {}));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/tasks/${task.id}/events`;
  const get = async (q: string) => (await (await fetch(`${base}?${q}`, { headers: { authorization: `Bearer ${mobileToken()}` } })).json()) as Answer;
  const page = await get('folded=1&limit=300');
  say(task.id, 'one more');
  const d = await get(`folded=1&limit=300&since=${page.version}`);
  assert.deepEqual([d.events?.map((e) => e.text), d.removed], [['one more'], []]);
  // The apps send `item=2` (`item=1` the builds before it; phoneitems.ts): a delta comes in the same item-only shape
  // as their page.
  for (const shape of ['2', '1']) {
    const itemPage = await get(`folded=1&limit=300&item=${shape}`);
    const changed = store.addEvent(task.id, { kind: 'user', text: `from the person ${shape}`, by: 'person', mode: 'continue' });
    const di = await get(`folded=1&limit=300&item=${shape}&since=${itemPage.version}`);
    const row = di.events?.find((e) => e.id === changed.id) as (Ev & { item?: { text?: string } }) | undefined;
    assert.ok(row?.item, `item=${shape}: the typed item`);
    assert.equal(row?.text, undefined, `item=${shape}: the text only once, in the item`);
    assert.equal(row?.item?.text, `from the person ${shape}`);
  }
});

test.after(() => {
  store.flushTasks();
  fs.rmSync(dir, { recursive: true, force: true });
});
