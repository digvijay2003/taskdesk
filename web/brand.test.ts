import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { brandAppName, brandState, brandTitle, parseBrandOverride, type Brand, type BrandOverride } from './brand.ts';

type Case = {
  name: string;
  existingUser: boolean;
  revealed: boolean;
  override: BrandOverride | null;
  brand: Brand;
  showReveal: boolean;
};

const { cases } = JSON.parse(fs.readFileSync(new URL('./brand.cases.json', import.meta.url), 'utf8')) as { cases: Case[] };

test('brandState matches every shared case in brand.cases.json', () => {
  assert.ok(cases.length >= 6);
  for (const c of cases) {
    assert.deepEqual(
      brandState({ existingUser: c.existingUser, revealed: c.revealed, override: c.override }),
      { brand: c.brand, showReveal: c.showReveal },
      c.name,
    );
  }
});

test('parseBrandOverride accepts only reveal, taskdesk, and dreamshift', () => {
  assert.equal(parseBrandOverride('?brand=reveal'), 'reveal');
  assert.equal(parseBrandOverride('?foo=1&brand=TASKDESK'), 'taskdesk');
  assert.equal(parseBrandOverride('?brand=dreamshift'), 'dreamshift');
  assert.equal(parseBrandOverride('?brand=other'), null);
  assert.equal(parseBrandOverride(''), null);
});

test('brandTitle formats document title with optional Needs you count', () => {
  assert.equal(brandAppName('taskdesk'), 'Taskdesk');
  assert.equal(brandAppName('dreamshift'), 'Dreamshift');
  assert.equal(brandTitle('taskdesk', 0), 'Taskdesk');
  assert.equal(brandTitle('taskdesk', 3), '(3) Taskdesk');
  assert.equal(brandTitle('dreamshift', 0), 'Dreamshift');
  assert.equal(brandTitle('dreamshift', 2), '(2) Dreamshift');
});
