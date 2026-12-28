const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startAtLogin } = require('./startatlogin.cjs');
const { loginItem, startupItem, updateExe, SQUIRREL_ID } = require('./updater.cjs');
const linux = require('./linux.cjs');

// Electron's Windows login item calls on a fake registry, as in updater.test.cjs: the Run key and
// Explorer\StartupApproved\Run, where an entry is marked on (02…) or off (03…).
function fakeWindows(name) {
  const run = new Map();
  const approved = new Map();
  const line = (s) => [s.path, ...(s.args || [])].join(' ');
  const on = (mark) => mark === undefined || /^0[02]00/.test(mark);
  const app = {
    isPackaged: true,
    setLoginItemSettings(s) {
      if (!s.openAtLogin) return void (approved.delete(name), run.delete(name));
      run.set(name, { path: s.path, args: s.args || [], line: line(s) });
      if (s.enabled === false) approved.set(name, '030000000000000000000000');
      else approved.delete(name);
    },
    getLoginItemSettings(o) {
      const launchItems = [...run]
        .filter(([, v]) => v.path.toLowerCase() === o.path.toLowerCase())
        .map(([k, v]) => ({ name: k, path: v.path, args: v.args, scope: 'user', enabled: on(approved.get(k)) }));
      return { openAtLogin: run.get(name)?.line === line(o), executableWillLaunchAtLogin: launchItems.some((i) => i.enabled), launchItems };
    },
  };
  return { app, run, approved };
}
const exe = path.join('/x', 'taskdesk', 'app-0.6.1', 'Taskdesk.exe');
// What main.cjs does at every start of the installed Windows app.
function windowsStart(w) {
  const item = loginItem(true, exe);
  const set = startupItem(item, w.app.getLoginItemSettings({ path: item.path, args: item.args }), SQUIRREL_ID);
  if (set) w.app.setLoginItemSettings(set);
}

test('Windows: the switch marks the Run entry off like Task Manager, and the next start keeps it off (#5582)', () => {
  const w = fakeWindows(SQUIRREL_ID);
  windowsStart(w);
  const s = startAtLogin({ app: w.app, platform: 'win32', execPath: exe, viaSquirrel: () => true });
  assert.equal(s.available, true);
  assert.equal(s.get(), true, 'a new install starts at sign-in');
  assert.equal(s.set(false), false);
  assert.equal(w.run.get(SQUIRREL_ID).line, `${updateExe(exe)} --processStart Taskdesk.exe`, 'the entry stays, marked off');
  assert.match(w.approved.get(SQUIRREL_ID), /^03/);
  windowsStart(w);
  assert.equal(s.get(), false, 'the next start does not turn it on again');
  assert.equal(s.set(true), true);
  assert.equal(w.approved.has(SQUIRREL_ID), false);
  windowsStart(w);
  assert.equal(s.get(), true);
});

test('Mac: only the app in /Applications has the switch; it adds and removes the login item', () => {
  let open = false;
  const app = { isPackaged: true, getLoginItemSettings: () => ({ openAtLogin: open }), setLoginItemSettings: (o) => void (open = o.openAtLogin) };
  const s = startAtLogin({ app, platform: 'darwin', execPath: '/Applications/Dreamshift.app/Contents/MacOS/Dreamshift' });
  assert.equal(s.available, true);
  assert.equal(s.get(), false);
  assert.equal(s.set(true), true);
  assert.equal(s.set(false), false);
  assert.equal(startAtLogin({ app, platform: 'darwin', execPath: '/Volumes/Dreamshift/Dreamshift.app/Contents/MacOS/Dreamshift' }).available, false, 'the disk image or Downloads: no switch');
});

test('Linux: a package or the AppImage has the switch, the zip and a dev run do not', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-startatlogin-'));
  const env = { APPIMAGE: path.join(home, 'Taskdesk-x86_64.AppImage') };
  const app = { isPackaged: true };
  linux.integrate({ kind: 'appimage', env, home, run: () => {} });
  const s = startAtLogin({ app, platform: 'linux', linuxKind: 'appimage', env, home });
  assert.equal(s.available, true);
  assert.equal(s.get(), true);
  assert.equal(s.set(false), false);
  linux.integrate({ kind: 'appimage', env, home, run: () => {} });
  assert.equal(s.get(), false, 'the next start keeps it off');
  assert.equal(s.set(true), true);
  assert.equal(startAtLogin({ app, platform: 'linux', linuxKind: 'portable', env, home }).available, false);
  assert.equal(startAtLogin({ app: { isPackaged: false }, platform: 'linux', linuxKind: 'appimage', env, home }).available, false, 'a dev run');
  assert.equal(startAtLogin({ app, platform: 'freebsd' }).available, false);
});
