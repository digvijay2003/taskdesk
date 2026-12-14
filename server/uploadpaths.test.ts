// The upload paths a message names, also with spaces in the file name (a macOS screenshot).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloadProfile, uploadCopyName, uploadPaths } from './uploadpaths.ts';

const root = '/srv/taskdesk/data/uploads/';
const files = new Set([
  `${root}2026-11-20/mwpc4yp5-Bildschirmfoto 2026-11-20 um 10.51.22.png`,
  `${root}2026-11-20/ab12-plain.png`,
]);
const isFile = (p: string) => files.has(p);

test('a file name with spaces is found whole', () => {
  const msg = `Center it.\n\nAttached files (open them with the Read tool):\n- ${root}2026-11-20/mwpc4yp5-Bildschirmfoto 2026-11-20 um 10.51.22.png\n- ${root}2026-11-20/ab12-plain.png`;
  assert.deepEqual(uploadPaths(msg, root, isFile), [...files]);
});

test('a path inside a sentence stops before the following words', () => {
  const msg = `See ${root}2026-11-20/ab12-plain.png, and fix it.`;
  assert.deepEqual(uploadPaths(msg, root, isFile), [`${root}2026-11-20/ab12-plain.png`]);
});

test('quoted path and unknown paths', () => {
  assert.deepEqual(uploadPaths(`open "${root}2026-11-20/ab12-plain.png" now`, root, isFile), [`${root}2026-11-20/ab12-plain.png`]);
  assert.deepEqual(uploadPaths(`${root}nope.png and more`, root, isFile), []);
});

test('an image number after the path is not part of it, also with spaces in the name', () => {
  const msg = `Center [image #1].\n\nAttached files (open them with the Read tool):\n- ${root}2026-11-20/mwpc4yp5-Bildschirmfoto 2026-11-20 um 10.51.22.png (image #1)\n- ${root}2026-11-20/ab12-plain.png (image #2)`;
  assert.deepEqual(uploadPaths(msg, root, isFile), [...files]);
});

test('a long sentence after the path is no error (ENAMETOOLONG, ENOTDIR from stat)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-up-')) + path.sep;
  fs.mkdirSync(path.join(dir, '2026-12-11'));
  const file = `${dir}2026-12-11/x1-Bildschirmfoto 2026-12-11 um 16.39.44.png`;
  fs.writeFileSync(file, 'png');
  // The same check the runner and the Mac place use: stat with throwIfNoEntry false still throws for these.
  const realIsFile = (p: string) => !!fs.statSync(p, { throwIfNoEntry: false })?.isFile();
  const long = ' and fix the bar that overflows to the right on narrow screens, then check it visually'.repeat(4);
  assert.deepEqual(uploadPaths(`Look at ${file}\` ${long}`, dir, realIsFile), [file]);
  // A path through a file (ENOTDIR) is no upload, and no error either.
  assert.deepEqual(uploadPaths(`Look at ${file}/more`, dir, realIsFile), []);
  fs.rmSync(dir, { recursive: true });
});

test('copy names are stable, shell-safe and distinct after cleanup and truncation', () => {
  const tail = `${'a'.repeat(220)}.txt`;
  const sources = ['合同.txt', '预算.txt', 'a b.txt', 'a_b.txt', `first-${tail}`, `second-${tail}`].map((name) => `/downloads/sam/${name}`);
  sources.push('/elsewhere/sam/a_b.txt');
  const names = sources.map(uploadCopyName);
  assert.equal(new Set(names).size, sources.length);
  for (const [i, name] of names.entries()) {
    assert.equal(uploadCopyName(sources[i]), name, 'copying the same source reuses its name');
    assert.match(name, /^[A-Za-z0-9][A-Za-z0-9._-]*\.txt$/);
    assert.ok(Buffer.byteLength(name) <= 200);
  }
});

test('a server-browser download names its profile', () => {
  const dl = '/srv/taskdesk/data/browser/downloads/';
  assert.equal(downloadProfile(`${dl}alex/client_secret.json`, dl), 'alex');
  assert.equal(downloadProfile(`${dl}alex/client (2).json`, dl), 'alex');
  assert.equal(downloadProfile(`${dl}alex`, dl), null);
  assert.equal(downloadProfile(`${dl}alex/sub/x.json`, dl), null);
  assert.equal(downloadProfile('/srv/taskdesk/data/uploads/2026-11-20/x.png', dl), null);
  assert.equal(downloadProfile(`${dl}/x.json`, dl), null);
});
