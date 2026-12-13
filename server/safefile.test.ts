import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { openSafe, readSafe, readTextSafe } from './safefile.ts';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'safefile-')));

test('reads a plain file inside its root', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'README.md'), 'hello');
  assert.equal(readTextSafe(path.join(root, 'README.md'), { roots: [root] }), 'hello');
});

test('a symlink at the end that leaves the root is refused', () => {
  const root = tmp();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'secret'), 'token');
  fs.symlinkSync(path.join(outside, 'secret'), path.join(root, 'README.md'));
  assert.equal(readTextSafe(path.join(root, 'README.md'), { roots: [root] }), null);
});

test('a symlinked folder on the way that leaves the root is refused', () => {
  const root = tmp();
  const outside = tmp();
  fs.writeFileSync(path.join(outside, 'secret'), 'token');
  fs.symlinkSync(outside, path.join(root, 'docs'));
  assert.equal(readTextSafe(path.join(root, 'docs', 'secret'), { roots: [root] }), null);
});

test('a link inside the root is fine', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'real.md'), 'inside');
  fs.symlinkSync(path.join(root, 'real.md'), path.join(root, 'README.md'));
  assert.equal(readTextSafe(path.join(root, 'README.md'), { roots: [root] }), 'inside');
});

test('a FIFO never blocks and is refused', { skip: process.platform === 'win32' }, () => {
  const root = tmp();
  const fifo = path.join(root, 'README.md');
  execFileSync('mkfifo', [fifo]);
  const started = Date.now();
  assert.equal(readTextSafe(fifo, { roots: [root] }), null);
  assert.ok(Date.now() - started < 2000);
});

test('folders, missing files and too large files are refused', () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, 'dir'));
  fs.writeFileSync(path.join(root, 'big'), Buffer.alloc(2048));
  assert.equal(readSafe(path.join(root, 'dir')), null);
  assert.equal(readSafe(path.join(root, 'missing')), null);
  assert.equal(readSafe(path.join(root, 'big'), { maxBytes: 1024 }), null);
  assert.equal(readSafe(path.join(root, 'big'), { maxBytes: 4096 })?.length, 2048);
});

test("someone else's file is refused when a uid is asked for", () => {
  const root = tmp();
  const f = path.join(root, 'a');
  fs.writeFileSync(f, 'x');
  const uid = fs.statSync(f).uid;
  assert.equal(readTextSafe(f, { uid }), 'x');
  assert.equal(readTextSafe(f, { uid: uid + 1 }), null);
});

test('openSafe gives the real path of what it opened and closes nothing it returns', () => {
  const root = tmp();
  fs.writeFileSync(path.join(root, 'real.md'), 'abc');
  fs.symlinkSync(path.join(root, 'real.md'), path.join(root, 'link.md'));
  const o = openSafe(path.join(root, 'link.md'), { roots: [root] });
  assert.ok(o);
  assert.equal(o.real, path.join(root, 'real.md'));
  assert.equal(o.size, 3);
  assert.equal(fs.readFileSync(o.fd, 'utf8'), 'abc');
  fs.closeSync(o.fd);
});
