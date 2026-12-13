import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { normalize, logosOf } from './phone-logos.mjs';

test('the phone apps’ logos match web/Logo.tsx (run node scripts/phone-logos.mjs after a change)', () => {
  execFileSync(process.execPath, [new URL('./phone-logos.mjs', import.meta.url).pathname, '--check'], { stdio: 'pipe' });
});

test('normalize: arc flags written together come apart, implicit repeats stay', () => {
  assert.equal(normalize('M2.84 2a1.273 1.273 0 100 2.547h14.1'), 'M 2.84 2 a 1.273 1.273 0 1 0 0 2.547 h 14.1');
  assert.equal(normalize('M3 6l6 6-6 6'), 'M 3 6 l 6 6 -6 6');
  assert.equal(normalize('M.5.5L1e-1 2z'), 'M .5 .5 L 1e-1 2 z');
});

test('logosOf: every entry with its paths and stroke attributes', () => {
  const l = logosOf(`  a: <path d="M0 0h1"></path>,\n  'b-c': <><path d="M1 1l2 2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /><path d="M0 0h2" fillOpacity=".3"></path></>,\n`);
  assert.deepEqual(l.map((x) => x.key), ['a', 'b-c']);
  assert.equal(l[1].paths[0].fill, 'none');
  assert.equal(l[1].paths[0].strokeWidth, '2');
  assert.equal(l[1].paths[1].opacity, '.3');
});
