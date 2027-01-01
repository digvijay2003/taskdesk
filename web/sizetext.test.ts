import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sizeText } from './sizetext.ts';

test('sizeText: bytes, whole KB, one decimal from MB on; a size that rounds to 1024 reads as the next unit', () => {
  assert.equal(sizeText(0, 'de'), '0 B');
  assert.equal(sizeText(512, 'de'), '512 B');
  assert.equal(sizeText(1024, 'de'), '1 KB');
  assert.equal(sizeText(1536, 'de'), '2 KB');
  assert.equal(sizeText(1023 * 1024, 'de'), '1023 KB');
  assert.equal(sizeText(1023.5 * 1024, 'de'), '1,0 MB');
  assert.equal(sizeText(1024 * 1024 - 1, 'de'), '1,0 MB');
  assert.equal(sizeText(1024 * 1024 * 1024 - 1, 'de'), '1,0 GB');
});

test('sizeText: the number follows the app language, not toFixed\'s dot', () => {
  const n = 1.5 * 1024 * 1024;
  assert.equal(sizeText(n, 'de'), '1,5 MB');
  assert.equal(sizeText(n, 'fr'), '1,5 MB');
  assert.equal(sizeText(n, 'es'), '1,5 MB');
  assert.equal(sizeText(2.25 * 1024 ** 3, 'de'), '2,3 GB');
});

test('one size rule: no other web file formats kilobytes itself', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const dir = import.meta.dirname;
  const own: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== 'i18n' && e.name !== 'dist') walk(p); continue; }
      if (!/\.tsx?$/.test(e.name) || /\.test\.tsx?$/.test(e.name) || p.endsWith('sizetext.ts')) continue;
      if (/\} KB`|\/ 1024\)\.toFixed/.test(fs.readFileSync(p, 'utf8'))) own.push(path.relative(dir, p));
    }
  };
  walk(dir);
  assert.deepEqual(own, [], 'use sizeText (web/sizetext.ts)');
});
