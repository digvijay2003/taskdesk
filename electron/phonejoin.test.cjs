// The phone-join QR link (phonejoin.cjs): the computer's name, cut at 60 characters, never through an emoji.
const test = require('node:test');
const assert = require('node:assert/strict');
const { makePair, qrLink } = require('./phonejoin.cjs');

test('the computer name in the QR link is cut at 60 without half an emoji', async () => {
  const { token, pub } = await makePair();
  const nameOf = (name) => new URL(qrLink(token, pub, name)).searchParams.get('name');
  assert.equal(nameOf(`${'a'.repeat(59)}📅tail`), 'a'.repeat(59));
  assert.equal(nameOf('Work MacBook'), 'Work MacBook');
  assert.equal(nameOf('bad "quote" and\ttab'), 'bad "quote" andtab');
});
