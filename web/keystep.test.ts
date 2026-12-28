import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { keyStepStart, keyTaken } from './keystep.ts';

// The same cases run on the iPhone (KeyStepTests.swift) and Android (KeyStepTest.kt).
const cases = JSON.parse(fs.readFileSync(new URL('./keystep.cases.json', import.meta.url), 'utf8'));

for (const c of cases.taken)
  test(`keyTaken: ${c.name}`, () => {
    assert.equal(keyTaken(c.view, c.leftPlan), c.taken);
  });

for (const c of cases.start)
  test(`keyStepStart: ${c.name}`, () => {
    assert.equal(keyStepStart(c.view, c.who, c.known), c.start);
  });

// Janik's fresh setup (2026-12): a first key refused, a second one taken. The screen's own "sent" flag was cleared by
// the old error before the flow answered, so S3 sat there with the masked key and a grey Continue. The rule reads only
// the flow: the refused key keeps S3, the taken one goes on, whatever the screen remembers.
test('a refused key, then a good one: S3 goes on once the flow is at its plan step', () => {
  const views = [
    { step: 'token', provider: 'hetzner', busy: '', error: 'Hetzner did not accept this API token.' },
    { step: 'token', provider: 'hetzner', busy: 'Reading your Hetzner account…', error: '' },
    { step: 'plan', provider: 'hetzner', busy: '', error: '' },
  ];
  assert.deepEqual(views.map((v) => keyTaken(v)), [false, false, true]);
});
