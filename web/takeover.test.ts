import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { proposalShown } from './takeover.ts';

const { cases } = JSON.parse(fs.readFileSync(new URL('./takeover.cases.json', import.meta.url), 'utf8'));

for (const c of cases) test(`proposalShown: ${c.name}`, () => assert.equal(proposalShown(c.proposal, c.me), c.shown));
