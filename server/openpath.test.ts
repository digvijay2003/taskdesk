// A file path clicked in the chat (POST /api/tasks/<id>/open-path, server/openpath.ts): it opens in the local browser
// with the same checks as the agent's `ui` open_local_browser `path`, also outside the chat's folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-openpath-')));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
const home = path.join(dir, 'home');
process.env.HOME = home;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
const work = path.join(home, 'work');
fs.mkdirSync(path.join(work, 'docs'), { recursive: true });
fs.mkdirSync(path.join(home, 'notes'), { recursive: true });
fs.mkdirSync(path.join(dir, 'elsewhere'), { recursive: true });
fs.writeFileSync(path.join(work, 'docs', 'plan.md'), '# Plan\n');
fs.writeFileSync(path.join(work, '.env'), 'SECRET=1\n');
fs.writeFileSync(path.join(work, 'credentials.json'), '{}');
fs.writeFileSync(path.join(home, 'notes', 'idea.md'), '# Idea\n');
fs.writeFileSync(path.join(dir, 'elsewhere', 'report.html'), '<p>report</p>');
fs.writeFileSync(path.join(dir, 'elsewhere', 'App.dmg'), Buffer.from([0, 1, 2, 3]));

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { resolveLocalBrowser } = await import('./localbrowser.ts');
const { pageToOpen } = await import('../web/localbrowser.ts');

const task = store.createTask({ prompt: 'x', cwd: work, model: 'opus' });
const open = (p: unknown) => callApi(LOCAL_CTX, 'POST', `/api/tasks/${task.id}/open-path`, { path: p });
type Page = { url: string; label: string; at: number; path?: string; byPerson?: boolean };
const pageOf = (r: { body: unknown }) => (r.body as { page: Page }).page;
/** The file a local browser address serves. */
const fileOf = (url: string) => {
  const r = resolveLocalBrowser(url);
  assert.equal(r.kind, 'file', url);
  fs.closeSync((r as { fd: number }).fd);
  return (r as { file: string }).file;
};

test('a file inside the chat folder opens, with its line taken off, and is kept as the person\'s page', async () => {
  const r = await open('docs/plan.md:12');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const page = pageOf(r);
  assert.match(page.url, /^\/local-browser\/[^/]+\/plan\.md$/);
  assert.equal(fileOf(page.url), path.join(work, 'docs', 'plan.md'));
  assert.equal(page.label, 'plan.md');
  assert.equal(page.path, path.join(work, 'docs', 'plan.md'));
  assert.equal(page.byPerson, true);
  const pages = store.getTask(task.id)!.localBrowserPages!;
  assert.equal(pages[0].url, page.url);
  // Another device does not open it by itself as the agent's new page.
  assert.equal(pageToOpen(pages, undefined, 0), null);
});

test('outside the chat folder: from the home (~/…) and an absolute path; a file without a preview too', async () => {
  const fromHome = await open('~/notes/idea.md');
  assert.equal(fromHome.status, 200, JSON.stringify(fromHome.body));
  assert.equal(fileOf(pageOf(fromHome).url), path.join(home, 'notes', 'idea.md'));
  assert.equal(pageOf(fromHome).path, path.join(home, 'notes', 'idea.md'));
  const abs = await open(path.join(dir, 'elsewhere', 'report.html'));
  assert.equal(abs.status, 200, JSON.stringify(abs.body));
  assert.equal(fileOf(pageOf(abs).url), path.join(dir, 'elsewhere', 'report.html'));
  const dmg = await open(`file://${path.join(dir, 'elsewhere', 'App.dmg')}`);
  assert.equal(dmg.status, 200, JSON.stringify(dmg.body));
  assert.equal(fileOf(pageOf(dmg).url), path.join(dir, 'elsewhere', 'App.dmg'));
});

test('refused: hidden and secret-looking files, .. parts, the home as a whole, not a path', async () => {
  for (const p of ['credentials.json', `${work}/.env`, '~/work/.env']) {
    const r = await open(p);
    assert.equal(r.status, 404, p);
  }
  for (const p of ['.env', '../home/notes/idea.md', `${work}/../notes/idea.md`, 'pnpm test', 'https://example.com/a.md', 42, '']) {
    const r = await open(p);
    assert.equal(r.status, 400, String(p));
  }
  const wide = await open(`${home}/`);
  assert.equal(wide.status, 404);
  assert.match((wide.body as { error: string }).error, /too wide/);
});

test('a file that does not exist: 404, and nothing is kept', async () => {
  const before = store.getTask(task.id)!.localBrowserPages;
  const r = await open('docs/missing.md');
  assert.equal(r.status, 404);
  assert.match((r.body as { error: string }).error, /does not exist/);
  assert.deepEqual(store.getTask(task.id)!.localBrowserPages, before);
});

test('an incognito chat has no folder here', async () => {
  const t = store.createTask({ prompt: 'x', cwd: work, model: 'opus' });
  store.updateTask(t.id, { incognito: true });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/open-path`, { path: 'docs/plan.md' });
  assert.equal(r.status, 400);
});

test('the phone listener allows the call', async () => {
  const { allowed } = await import('./mobile.ts');
  assert.equal(allowed('POST', ['api', 'tasks', 'abc', 'open-path']), true);
});
