// The desktop app's port of isThisMachine and isLoopbackName (thismachine.cjs) against the shared cases of
// kit/lib/localaddr.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { isLoopbackName, isThisMachine } = require('./thismachine.cjs');

const cases = require(path.join(__dirname, '..', 'web', 'localaddr.cases.json'));

test('isThisMachine and isLoopbackName: the shared cases (web/localaddr.cases.json)', () => {
  for (const c of cases.thisMachine) assert.equal(isThisMachine(c.host), c.is, c.host);
  for (const c of cases.loopbackName) assert.equal(isLoopbackName(c.host), c.is, c.host);
});
