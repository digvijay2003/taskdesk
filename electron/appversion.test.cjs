const { test } = require('node:test');
const assert = require('node:assert/strict');
const { shownVersion, aboutOptions, aboutDialog, aboutParent } = require('./appversion.cjs');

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

test('the About dialog: the brand in its title and name, version and build, "Formerly Taskdesk" only as Dreamshift (#5198, #5203)', () => {
  const s = shownVersion({ version: '0.6.328', taskdesk: { version: '0.6.0', build: 328 } }, '0.6.328');
  assert.deepEqual(aboutDialog(s, 'Dreamshift', 'About Dreamshift'), { type: 'none', title: 'About Dreamshift', message: 'Dreamshift', detail: 'Version 0.6.0 (build 328)\nFormerly Taskdesk' });
  assert.deepEqual(aboutDialog(shownVersion(null, '0.5.2'), 'Taskdesk', 'About Taskdesk'), { type: 'none', title: 'About Taskdesk', message: 'Taskdesk', detail: 'Version 0.5.2' });
});

test('About is a window of its own on the Mac, never a sheet over the main window; elsewhere it sits on the visible window', () => {
  const win = { isDestroyed: () => false, isVisible: () => true };
  assert.equal(aboutParent('darwin', win), null);
  assert.equal(aboutParent('win32', win), win);
  assert.equal(aboutParent('linux', win), win);
  assert.equal(aboutParent('linux', { isDestroyed: () => false, isVisible: () => false }), null);
  assert.equal(aboutParent('win32', { isDestroyed: () => true, isVisible: () => true }), null);
  assert.equal(aboutParent('win32', null), null);
});
