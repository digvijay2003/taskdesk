const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createQuitGuard, QUIT_MAX_MS } = require('./quitguard.cjs');
const updater = require('./updater.cjs');

// Timers by hand: `fire()` runs what is due.
function fakeTimers() {
  const due = new Map();
  let n = 0;
  return {
    set: (fn, ms) => (due.set(++n, { fn, ms }), n),
    clear: (h) => due.delete(h),
    pending: () => [...due.values()],
    fire: () => {
      const all = [...due.entries()];
      due.clear();
      for (const [, t] of all) t.fn();
    },
  };
}

test('quit guard: quitting from begin, until cancel', () => {
  const timers = fakeTimers();
  const g = createQuitGuard({ timers });
  assert.equal(g.quitting(), false);
  g.begin('quit');
  assert.equal(g.quitting(), true);
  assert.equal(timers.pending()[0].ms, QUIT_MAX_MS);
  g.cancel('the install failed');
  assert.equal(g.quitting(), false);
  assert.equal(timers.pending().length, 0, 'the safety timer goes with it');
});

test('quit guard: a process still alive a minute after the quit began goes on as if none began', () => {
  const timers = fakeTimers();
  const g = createQuitGuard({ timers });
  g.begin('quit');
  g.begin('exit'); // a second begin restarts the one timer
  assert.equal(timers.pending().length, 1);
  timers.fire();
  assert.equal(g.quitting(), false);
});

test('quit guard: a page cannot cancel a quit that began, but may before it', () => {
  const g = createQuitGuard({ timers: fakeTimers() });
  let prevented = 0;
  const ev = { preventDefault: () => prevented++ };
  g.willPreventUnload(ev);
  assert.equal(prevented, 0, 'no quit: the page asks the person as usual');
  g.begin('quit');
  g.willPreventUnload(ev);
  assert.equal(prevented, 1, 'quitting: the unload goes through');
});

test('quit guard: a page with unsaved changes may be left when the person says Leave', () => {
  const g = createQuitGuard({ timers: fakeTimers() });
  let prevented = 0;
  const ev = { preventDefault: () => prevented++ };
  g.willPreventUnload(ev, () => false);
  assert.equal(prevented, 0, 'Stay: the page stays');
  g.willPreventUnload(ev, () => true);
  assert.equal(prevented, 1, 'Leave: the page goes');
});

// The updater's wiring on the Mac: beforeInstall right before quitAndInstall, installFailed when an error follows it.
function macUpdater(calls) {
  const au = new EventEmitter();
  au.quitAndInstall = () => calls.push('quitAndInstall');
  au.setFeedURL = () => {};
  au.checkForUpdates = () => {};
  const app = { getVersion: () => '1.0.0', isPackaged: true };
  const u = updater.setup({
    app,
    autoUpdater: au,
    net: { fetch: async () => ({ ok: false }) },
    mac: true,
    isInstalled: true,
    every: null,
    firstAfter: null,
    beforeInstall: () => calls.push('beforeInstall'),
    installFailed: () => calls.push('installFailed'),
  });
  return { au, u };
}

test('updater: Update Now with a downloaded update: beforeInstall first, then quitAndInstall', async () => {
  const calls = [];
  const { au, u } = macUpdater(calls);
  au.emit('update-downloaded');
  assert.equal(u.state(), 'ready');
  assert.equal(await u.now(), 'restarting');
  assert.deepEqual(calls, ['beforeInstall', 'quitAndInstall']);
  // The install failed: no quit follows, the guard must let go.
  au.emit('error', new Error('could not install'));
  assert.deepEqual(calls, ['beforeInstall', 'quitAndInstall', 'installFailed']);
  // A later error (a check) is no failed install.
  au.emit('error', new Error('offline'));
  assert.equal(calls.filter((c) => c === 'installFailed').length, 1);
});

test('updater: an error without an install does not call installFailed', () => {
  const calls = [];
  const { au } = macUpdater(calls);
  au.emit('error', new Error('offline'));
  assert.deepEqual(calls, []);
});

test('the wiring in main.cjs: before-quit, exit, the updater hooks and will-prevent-unload use the guard', () => {
  const src = require('node:fs').readFileSync(require('node:path').join(__dirname, 'main.cjs'), 'utf8');
  assert.match(src, /app\.on\('before-quit', \(\) => \(quitGuard\.begin\(/);
  assert.match(src, /process\.on\('exit', \(\) => \{\s*quitGuard\.begin\(/);
  assert.match(src, /beforeInstall: \(\) => quitGuard\.begin\(/);
  assert.match(src, /installFailed: \(\) => quitGuard\.cancel\(/);
  assert.match(src, /contents\.on\('will-prevent-unload', \(ev\) =>\s*quitGuard\.willPreventUnload\(ev,/);
  assert.match(src, /mesh\.portPlan\(\{ free: await mesh\.waitPortFree\(MESH\.port\), quitting: quitting\(\) \}\)/);
});
