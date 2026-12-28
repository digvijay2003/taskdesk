const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { brandIconPath, brandOf, brandTitle, initialDesktopBrand } = require('./brand.cjs');

test('initialDesktopBrand: existing install before reveal starts as Taskdesk, fresh or revealed starts as Dreamshift', () => {
  assert.equal(initialDesktopBrand({ prefs: {}, hasExistingState: true }), 'taskdesk');
  assert.equal(initialDesktopBrand({ prefs: { brandRevealed: false }, hasExistingState: true }), 'taskdesk');
  assert.equal(initialDesktopBrand({ prefs: { brandRevealed: true }, hasExistingState: true }), 'dreamshift');
  assert.equal(initialDesktopBrand({ prefs: {}, hasExistingState: false }), 'dreamshift');
  assert.equal(initialDesktopBrand({ prefs: null, hasExistingState: false }), 'dreamshift');
});

test('brandIconPath picks platform-appropriate Dreamshift or Taskdesk icon', () => {
  const root = '/app';
  assert.equal(brandIconPath(root, 'taskdesk', 'darwin'), path.join(root, 'assets', 'Taskdesk.png'));
  assert.equal(brandIconPath(root, 'dreamshift', 'darwin'), path.join(root, 'assets', 'Dreamshift.png'));
  assert.equal(brandIconPath(root, 'dreamshift', 'linux'), path.join(root, 'assets', 'Dreamshift.png'));
  assert.equal(brandIconPath(root, 'dreamshift', 'win32'), path.join(root, 'assets', 'Dreamshift.ico'));
  assert.equal(brandIconPath(root, 'taskdesk', 'win32'), path.join(root, 'assets', 'Taskdesk.ico'));
});

test('brandOf and brandTitle normalize values safely', () => {
  assert.equal(brandOf('taskdesk'), 'taskdesk');
  assert.equal(brandOf('dreamshift'), 'dreamshift');
  assert.equal(brandOf('other'), 'dreamshift');
  assert.equal(brandTitle('taskdesk'), 'Taskdesk');
  assert.equal(brandTitle('dreamshift'), 'Dreamshift');
});

test('titled: every native message box gets the brand name as its title, an own title stays', () => {
  const { titled } = require('./brand.cjs');
  const win = { id: 1 };
  assert.deepEqual(titled([{ message: 'Hi' }], 'Dreamshift'), [{ message: 'Hi', title: 'Dreamshift' }]);
  const [w, o] = titled([win, { message: 'Hi' }], 'Dreamshift');
  assert.equal(w, win);
  assert.deepEqual(o, { message: 'Hi', title: 'Dreamshift' });
  assert.equal(titled([win, { message: 'Hi', title: 'Own' }], 'Dreamshift')[1].title, 'Own');
  const opts = { message: 'Hi' };
  titled([opts], 'Dreamshift');
  assert.equal(opts.title, undefined); // the caller's object is left as it was
});
