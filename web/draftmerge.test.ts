import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { holdsParagraph } from './draftmerge.ts';
import { givenBackText } from './sendlater.ts';

type Case = { name: string; back: string; box: string; holds: boolean; want: string };
const { cases } = JSON.parse(readFileSync(new URL('./draftmerge.cases.json', import.meta.url), 'utf8')) as { cases: Case[] };

test('a text that comes back into the box: every case of web/draftmerge.cases.json (the phones run them too)', () => {
  assert.ok(cases.length > 10);
  for (const c of cases) {
    assert.equal(holdsParagraph(c.box, c.back), c.holds, c.name);
    // The Inbox's reply box (send later, Undo of a send) follows the same rule.
    assert.equal(givenBackText(c.back, c.box), c.want, c.name);
  }
});
