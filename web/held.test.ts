import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { heldText, unlessHeld } from './held.ts';

const { cases } = JSON.parse(fs.readFileSync(new URL('./held.cases.json', import.meta.url), 'utf8'));

for (const c of cases) test(`heldText: ${c.name}`, () => assert.equal(heldText(c.answer), c.text));

for (const c of cases)
  test(`unlessHeld: ${c.name}: a caller's success note only when nothing waits`, () => {
    let noted = 0;
    unlessHeld(c.answer, () => noted++);
    assert.equal(noted, c.text === null ? 1 : 0);
  });
