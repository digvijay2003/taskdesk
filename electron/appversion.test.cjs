const { test } = require('node:test');
const assert = require('node:assert/strict');
const { shownVersion, aboutOptions } = require('./appversion.cjs');

test('the desktop app shows the Dreamshift version and its build, not the updaters\' number', () => {
  const s = shownVersion({ version: '0.3.195', taskdesk: { version: '0.3.3', build: 195 } }, '0.3.195');
  assert.deepEqual(s, { version: '0.3.3', build: 195, technical: '0.3.195', label: '0.3.3 (build 195)' });
  assert.deepEqual(aboutOptions(s), { applicationName: 'Dreamshift', applicationVersion: '0.3.3', version: 'build 195', copyright: 'Formerly Taskdesk' });
});

test('without the entry (pnpm app, an older build) only the technical version', () => {
  const s = shownVersion({ version: '0.3.2' }, '0.3.2');
  assert.equal(s.label, '0.3.2');
  assert.equal(s.build, null);
  assert.deepEqual(aboutOptions(s), { applicationName: 'Dreamshift', applicationVersion: '0.3.2', copyright: 'Formerly Taskdesk' });
  assert.equal(shownVersion(null, '1.2.3').label, '1.2.3');
  // A local build without --build: the version, no build.
  assert.equal(shownVersion({ taskdesk: { version: '0.3.3' } }, '0.3.3').label, '0.3.3');
  assert.equal(shownVersion({ taskdesk: { version: 'x', build: -1 } }, '0.3.9').label, '0.3.9');
});
