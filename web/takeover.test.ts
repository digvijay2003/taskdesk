import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { proposalShown } from './takeover.ts';

const { cases } = JSON.parse(fs.readFileSync(new URL('./takeover.cases.json', import.meta.url), 'utf8'));

for (const c of cases) test(`proposalShown: ${c.name}`, () => assert.equal(proposalShown(c.proposal, c.me), c.shown));

import { offeredToMe, withOffers } from './takeover.ts';

test('offeredToMe: only an open offer to me', () => {
  assert.equal(offeredToMe({ ownerOffer: { to: 'tim' } }, 'tim'), true);
  assert.equal(offeredToMe({ ownerOffer: { to: 'tim' } }, 'ann'), false);
  assert.equal(offeredToMe({ ownerOffer: { to: 'tim', taken: true } }, 'tim'), false);
  assert.equal(offeredToMe({ ownerOffer: { to: 'tim' }, status: 'archived' }, 'tim'), false);
  assert.equal(offeredToMe({ ownerOffer: { to: 'tim' } }, null), false);
  assert.equal(offeredToMe({}, 'tim'), false);
});

test('withOffers: offers to me come first, whatever list they are in', () => {
  const a = { id: 'a' }, b = { id: 'b' }, o = { id: 'o', ownerOffer: { to: 'tim' } };
  assert.deepEqual(withOffers([a, b], [a, b, o], false, 'tim').map((t) => t.id), ['o', 'a', 'b']);
  assert.deepEqual(withOffers([a, o, b], [a, b, o], false, 'tim').map((t) => t.id), ['o', 'a', 'b']);
  assert.deepEqual(withOffers([a, b], [a, b, o], true, 'tim').map((t) => t.id), ['a', 'b']);
  assert.deepEqual(withOffers([a, b], [a, b, o], false, 'ann').map((t) => t.id), ['a', 'b']);
});

const { offered } = JSON.parse(fs.readFileSync(new URL('./takeover.cases.json', import.meta.url), 'utf8'));
for (const c of offered) test(`offeredToMe: ${c.name}`, () => assert.equal(offeredToMe({ ownerOffer: c.ownerOffer, status: c.status }, c.me), c.offered));
