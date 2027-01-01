import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chatEnd, tailParam, type EndEvent } from './chattail.ts';

test('tail parameter', () => {
  assert.equal(tailParam('60'), 60);
  assert.equal(tailParam('5000'), 5000);
  for (const v of [null, '', '0', '-1', '1.5', 'x', '5001']) assert.equal(tailParam(v), undefined);
});

test('a chat end keeps its run and the cards above it (chatend.cases.json, also run by Android)', () => {
  const { cases } = JSON.parse(readFileSync(new URL('./chatend.cases.json', import.meta.url), 'utf8')) as {
    cases: { name: string; keep: number; events: (EndEvent & { id: string })[]; kept: string[]; from: string; older: number }[];
  };
  for (const c of cases) {
    const end = chatEnd(c.events, c.keep);
    assert.deepEqual({ kept: end.at.map((i) => c.events[i].id), from: c.events[end.start].id, older: end.older }, { kept: c.kept, from: c.from, older: c.older }, c.name);
  }
});
