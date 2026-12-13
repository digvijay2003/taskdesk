// Previews: a page the agent opens in the preview (`ui` open_artifact) is kept on the task, so the details panel can
// open it again after it was closed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-previews-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { taskdeskTools } = await import('./tools.ts');
const { previewName, previewAgo, previewFailure, restartAsk, previewAddress } = await import('../web/previews.ts');

test('addPreview: newest first, one per address, keeps the old label, at most 8', () => {
  let l = store.addPreview(undefined, 'https://a.example.com/', 'A', 1);
  l = store.addPreview(l, 'https://b.example.com/', 'B', 2);
  l = store.addPreview(l, 'https://a.example.com/', '', 3);
  assert.deepEqual(l, [
    { url: 'https://a.example.com/', label: 'A', at: 3 },
    { url: 'https://b.example.com/', label: 'B', at: 2 },
  ]);
  for (let i = 0; i < 10; i++) l = store.addPreview(l, `https://x${i}.example.com/`, '', 10 + i);
  assert.equal(l.length, 8);
  assert.equal(l[0].url, 'https://x9.example.com/');
});

test('ui open_artifact keeps the page on the task; other actions do not', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const ui = taskdeskTools(t.id, () => ({ ask: null, done: null }) as never).find((x) => x.name === 'ui')!;
  await ui.handler({ action: 'open_artifact', url: 'https://host.tailXXXX.ts.net:5701/', label: 'Pricing' });
  await ui.handler({ action: 'open_browser', url: 'https://example.com/' });
  assert.deepEqual(store.getTask(t.id)!.previews?.map((p) => [p.url, p.label]), [['https://host.tailXXXX.ts.net:5701/', 'Pricing']]);
});

test('a file preview keeps its absolute path for the phone apps (#1413)', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  fs.mkdirSync(path.join(dir, 'site'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'site', 'index.html'), '<p>hi</p>');
  const ui = taskdeskTools(t.id, () => ({ ask: null, done: null }) as never).find((x) => x.name === 'ui')!;
  await ui.handler({ action: 'open_artifact', path: 'site/index.html' });
  const [p] = store.getTask(t.id)!.previews!;
  assert.match(p.url, /^\/preview\/[^/]+\/index\.html$/);
  assert.equal(p.path, path.join(dir, 'site', 'index.html'));
  // The same page again by its URL keeps the path; a web page has none.
  assert.equal(store.addPreview([p], p.url, '', 5)[0].path, p.path);
  assert.equal(store.addPreview(undefined, 'https://a.example.com/', '', 1)[0].path, undefined);
});

test('sourcePath: file:// off and decoded, relative from the task folder', async () => {
  const { sourcePath } = await import('./tools.ts');
  assert.equal(sourcePath('file:///tmp/My%20Site/index.html'), '/tmp/My Site/index.html');
  assert.equal(sourcePath('file://localhost/tmp/a.html'), '/tmp/a.html');
  assert.equal(sourcePath('out/a.html', '/srv/work'), '/srv/work/out/a.html');
  assert.equal(sourcePath('/abs/a.html', '/srv/work'), '/abs/a.html');
});

test('previewName and previewAgo', () => {
  assert.equal(previewName({ url: 'https://x', label: ' Pricing ' }), 'Pricing');
  assert.equal(previewName({ url: 'https://host.tailXXXX.ts.net:5701/ui/', label: '' }), 'host:5701/ui/');
  assert.equal(previewName({ url: 'not a url', label: '' }), 'not a url');
  assert.equal(previewName({ url: 'http://127.0.0.1:5173/', label: '' }), '127.0.0.1:5173');
  assert.equal(previewName({ url: 'http://192.168.1.20:3000/app', label: '' }), '192.168.1.20:3000/app');
  assert.equal(previewName({ url: 'http://[::1]:8080/', label: '' }), '[::1]:8080');
  assert.equal(previewName({ url: 'http://localhost:3000/', label: '' }), 'localhost:3000');
  const now = 10 * 86_400_000;
  assert.equal(previewAgo(now - 10_000, now), 'now');
  assert.equal(previewAgo(now - 5 * 60_000, now), '5 min');
  assert.equal(previewAgo(now - 2 * 3_600_000, now), '2 h');
  assert.equal(previewAgo(now - 3 * 86_400_000, now), '3 d');
});

test('previewFailure: a page whose server is gone says so; restartAsk names the page', () => {
  assert.equal(previewFailure('https://host.tailXXXX.ts.net:5774/#/x', 'ERR_CONNECTION_REFUSED'), 'stopped');
  assert.equal(previewFailure('https://host.tailXXXX.ts.net:5774/#/x', 'HTTP_502'), 'stopped');
  assert.equal(previewFailure('https://host.tailXXXX.ts.net:5774/#/x', 'HTTP_503'), 'stopped');
  assert.equal(previewFailure('https://host.tailXXXX.ts.net:5774/#/x', 'HTTP_504'), 'stopped');
  assert.equal(previewFailure('http://localhost:5173/', 'ERR_CONNECTION_REFUSED'), 'local');
  assert.equal(previewFailure('https://host.tailXXXX.ts.net:5774/', 'ERR_NAME_NOT_RESOLVED'), 'other');
  const ask = restartAsk({ url: 'https://host.tailXXXX.ts.net:5774/', label: 'AI models demo' });
  assert.match(ask, /"AI models demo" \(https:\/\/host\.tailXXXX\.ts\.net:5774\/\)/);
  assert.match(ask, /start its server again/);
});

test('previewAddress: host and port for web pages, empty for task files', () => {
  assert.equal(previewAddress('https://host.tailXXXX.ts.net:5774/#/models'), 'host.tailxxxx.ts.net:5774');
  assert.equal(previewAddress('http://localhost:5173/app'), 'localhost:5173');
  assert.equal(previewAddress('https://example.com/docs'), 'example.com');
  assert.equal(previewAddress('https://host.tailXXXX.ts.net/preview/abc/index.html'), '');
  assert.equal(previewAddress('/preview/abc/index.html'), '');
  assert.equal(previewAddress('not a url'), '');
});
