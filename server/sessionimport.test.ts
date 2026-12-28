// "Bring in sessions": a session of this machine becomes a task that resumes it; Dreamshift's own and taken ones are not
// offered again; a computer's folder maps below this home.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-import-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_MOBILE = '0';

const app = path.join(dir, 'app');
fs.mkdirSync(app);
const proj = path.join(dir, '.claude', 'projects', '-app');
fs.mkdirSync(proj, { recursive: true });
const at = new Date().toISOString();
const line = (o: unknown) => JSON.stringify(o);
fs.writeFileSync(path.join(proj, 'aaaaaaaa-1111.jsonl'), [
  line({ type: 'user', entrypoint: 'cli', cwd: app, timestamp: at, message: { role: 'user', content: 'Build the login page' } }),
  line({ type: 'assistant', cwd: app, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'Done: the page is at /login.' }] } }),
].join('\n'));
fs.writeFileSync(path.join(proj, 'bbbbbbbb-2222.jsonl'), line({ type: 'user', entrypoint: 'cli', cwd: app, timestamp: at, message: { role: 'user', content: 'Second one' } }));

const store = await import('./store.ts');
const { importable, importSessions, localFolder, readPicks, HERE, MAX_PICKS } = await import('./sessionimport.ts');
const { getEvents, getTask } = store;

test('lists this machine\'s sessions, leaves out ids Dreamshift already had', async () => {
  const own = store.createTask({ prompt: 'x', cwd: app, model: 'opus' });
  store.updateTask(own.id, { sessionId: 'bbbbbbbb-2222' });
  // Dreamshift's own ids stay out also after the task moves on to a new session.
  store.updateTask(own.id, { sessionId: 'zzzzzzzz-9999' });
  const [here] = await importable(null);
  assert.equal(here.id, HERE);
  assert.deepEqual(here.sessions.map((s) => s.id), ['aaaaaaaa-1111']);
});

test('a picked session becomes a task that resumes it, with its conversation in the chat', async () => {
  const r = await importSessions(null, [{ from: HERE, engine: 'claude', id: 'aaaaaaaa-1111' }]);
  assert.equal(r.failed.length, 0);
  const t = getTask(r.imported[0].taskId)!;
  assert.equal(t.sessionId, 'aaaaaaaa-1111');
  assert.equal(t.sessionProvider, 'claude');
  assert.equal(t.sessionPlace, 'mac');
  assert.equal(t.cwd, app);
  assert.equal(t.status, 'input');
  assert.equal(t.imported?.engine, 'claude');
  const evs = getEvents(t.id);
  assert.deepEqual(evs.filter((e) => e.kind === 'user' || e.kind === 'assistant').map((e) => [e.kind, (e as { text: string }).text]), [['user', 'Build the login page'], ['assistant', 'Done: the page is at /login.']]);
  // Not offered or imported twice.
  assert.deepEqual((await importable(null))[0].sessions, []);
  assert.equal((await importSessions(null, [{ from: HERE, engine: 'claude', id: 'aaaaaaaa-1111' }])).failed[0].error, 'already in Dreamshift');
});

test('a computer\'s folder maps below this home, else the home', () => {
  const has = (p: string) => p === '/home/b/Source/app';
  assert.equal(localFolder('/Users/a/Source/app', '/Users/a', '/home/b', has), '/home/b/Source/app');
  assert.equal(localFolder('/Users/a/Other', '/Users/a', '/home/b', has), '/home/b');
  assert.equal(localFolder(null, '/Users/a', '/home/b', has), '/home/b');
});

test('picks past one request\'s limit are answered as failed, none is dropped without an answer', async () => {
  const picks = Array.from({ length: MAX_PICKS + 2 }, (_, i) => ({ from: HERE, engine: 'claude' as const, id: `nnnnnnnn-${i}` }));
  const r = await importSessions(null, picks);
  assert.equal(r.imported.length + r.failed.length, picks.length);
  assert.deepEqual(r.failed.slice(MAX_PICKS).map((f) => [f.id, f.error]), [
    [`nnnnnnnn-${MAX_PICKS}`, `not brought in: at most ${MAX_PICKS} per request`],
    [`nnnnnnnn-${MAX_PICKS + 1}`, `not brought in: at most ${MAX_PICKS} per request`],
  ]);
  assert.ok(r.failed.slice(0, MAX_PICKS).every((f) => f.error === 'not found'), 'the first ones were looked up');
});

test('picks are checked', () => {
  assert.equal(typeof readPicks({ picks: [{ from: 'here', engine: 'gpt', id: 'aaaaaaaa' }] }), 'string');
  assert.equal(typeof readPicks({ picks: [{ from: 'here', engine: 'claude', id: '../x' }] }), 'string');
  assert.deepEqual(readPicks({ picks: [{ from: 'here', engine: 'codex', id: 'aaaaaaaa-1' }] }), [{ from: 'here', engine: 'codex', id: 'aaaaaaaa-1' }]);
});

test('a failed import can retry, but concurrent imports create only one task', async () => {
  const id = 'cccccccc-3333';
  const picks = [{ from: HERE, engine: 'claude' as const, id }];
  const missing = await importSessions(null, picks);
  assert.deepEqual(missing.failed, [{ id, error: 'not found' }]);

  fs.copyFileSync(path.join(proj, 'aaaaaaaa-1111.jsonl'), path.join(proj, id + '.jsonl'));
  const results = await Promise.all([importSessions(null, picks), importSessions(null, picks)]);
  assert.equal(results.flatMap((r) => r.imported).length, 1);
  assert.deepEqual(results.flatMap((r) => r.failed), [{ id, error: 'already in Dreamshift' }]);
  assert.equal(store.listTasks().filter((t) => t.sessionId === id).length, 1);
});
