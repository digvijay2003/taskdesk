const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const linux = require('./linux.cjs');

test('installKind: AppImage, a package, or a plain folder', () => {
  const none = () => {
    throw new Error('ENOENT');
  };
  assert.equal(linux.installKind({ env: { APPIMAGE: '/h/Taskdesk.AppImage' }, exists: () => true, read: none }), 'appimage');
  // APPIMAGE left in the environment by an AppImage that started this one: the file must be there.
  assert.equal(linux.installKind({ env: { APPIMAGE: '/gone' }, exists: () => false, read: none }), 'portable');
  assert.equal(linux.installKind({ env: {}, resourcesPath: '/opt/Taskdesk/resources', read: (p) => (p === '/opt/Taskdesk/resources/package-type' ? 'deb\n' : none()) }), 'deb');
  assert.equal(linux.installKind({ env: {}, resourcesPath: '/r', read: () => 'rpm' }), 'rpm');
  assert.equal(linux.installKind({ env: {}, resourcesPath: '/r', read: () => 'snap' }), 'portable');
  assert.equal(linux.installKind({ env: {}, resourcesPath: '/r', read: none }), 'portable');
});

test('desktop entries: the menu entry handles taskdesk://, the sign-in entry does not', () => {
  const menu = linux.desktopEntry({ exec: '/home/a b/Taskdesk-x86_64.AppImage' });
  assert.match(menu, /^\[Desktop Entry\]\n/);
  assert.match(menu, /^Exec="\/home\/a b\/Taskdesk-x86_64\.AppImage" %U$/m);
  assert.match(menu, /^MimeType=x-scheme-handler\/taskdesk;x-scheme-handler\/dreamshift;$/m);
  assert.match(menu, /^StartupWMClass=taskdesk$/m);
  const auto = linux.desktopEntry({ exec: '/usr/bin/taskdesk-desktop', autostart: true });
  assert.match(auto, /^Exec=\/usr\/bin\/taskdesk-desktop$/m);
  assert.doesNotMatch(auto, /MimeType|%U/);
  assert.equal(linux.execQuote('/a/$x"`\\'), '"/a/\\$x\\"\\`\\\\"');
});

test('autostartPlan: writes it, keeps it when turned off or already right', () => {
  const want = linux.desktopEntry({ exec: '/x/T.AppImage', autostart: true });
  assert.equal(linux.autostartPlan(null, '/x/T.AppImage'), want);
  assert.equal(linux.autostartPlan(want, '/x/T.AppImage'), null);
  // The AppImage moved: the entry follows.
  assert.equal(linux.autostartPlan(linux.desktopEntry({ exec: '/old/T.AppImage', autostart: true }), '/x/T.AppImage'), want);
  assert.equal(linux.autostartPlan(`${want}Hidden=true\n`, '/x/T.AppImage'), null);
  assert.equal(linux.autostartPlan(want.replace('X-GNOME-Autostart-enabled=true', 'X-GNOME-Autostart-enabled=false'), '/x/T.AppImage'), null);
});

test('protocolUrl and launcher', () => {
  assert.equal(linux.protocolUrl(['/opt/Taskdesk/taskdesk', '--no-sandbox', 'taskdesk://tile']), 'taskdesk://tile');
  assert.equal(linux.protocolUrl(['x', 'https://example.com']), null);
  assert.equal(linux.launcher('appimage', { env: { APPIMAGE: '/a/T.AppImage' } }), '/a/T.AppImage');
  assert.equal(linux.launcher('deb'), '/usr/bin/taskdesk-desktop');
  assert.equal(linux.launcher('portable', { execPath: '/x/taskdesk' }), '/x/taskdesk');
});

test('integrate writes the sign-in start and, for the AppImage, the menu entry and icon', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-linux-'));
  const icon = path.join(home, 'icon.png');
  fs.writeFileSync(icon, 'png');
  const ran = [];
  const env = { APPIMAGE: path.join(home, 'Taskdesk-x86_64.AppImage') };
  linux.integrate({ kind: 'appimage', icon, env, home, run: (cmd, args) => ran.push([cmd, ...args]) });
  const entry = fs.readFileSync(path.join(home, '.local/share/applications/taskdesk.desktop'), 'utf8');
  assert.match(entry, new RegExp(`^Exec=${env.APPIMAGE.replace(/[.]/g, '\\.')} %U$`, 'm'));
  assert.equal(fs.readFileSync(path.join(home, '.local/share/icons/hicolor/512x512/apps/taskdesk.png'), 'utf8'), 'png');
  assert.match(fs.readFileSync(path.join(home, '.config/autostart/taskdesk.desktop'), 'utf8'), /X-GNOME-Autostart-enabled=true/);
  // Both names of the scheme (deeplink.cjs).
  assert.deepEqual(ran.map((r) => r[0]), ['update-desktop-database', 'xdg-mime', 'xdg-mime']);
  assert.deepEqual(ran.slice(1).map((r) => r.at(-1)), ['x-scheme-handler/taskdesk', 'x-scheme-handler/dreamshift']);
  // Unchanged: nothing runs again. Turned off by the person: stays off.
  const auto = path.join(home, '.config/autostart/taskdesk.desktop');
  fs.writeFileSync(auto, 'Hidden=true\n');
  linux.integrate({ kind: 'appimage', icon, env, home, run: (cmd) => ran.push([cmd]) });
  assert.equal(ran.length, 3);
  assert.equal(fs.readFileSync(auto, 'utf8'), 'Hidden=true\n');
  // A package: only the sign-in start (the package has the menu entry).
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'td-linux-'));
  linux.integrate({ kind: 'deb', env: {}, home: home2, run: () => assert.fail('no menu entry for a package') });
  assert.match(fs.readFileSync(path.join(home2, '.config/autostart/taskdesk.desktop'), 'utf8'), /^Exec=\/usr\/bin\/taskdesk-desktop$/m);
  assert.equal(fs.existsSync(path.join(home2, '.local/share/applications')), false);
  linux.integrate({ kind: 'portable', env: {}, home: home2 });
});

test('restartPlan: an AppImage starts again from its file, a .deb/.rpm from its binary, with the given arguments', () => {
  const argv = ['/tmp/.mount_TaskdeXYZ/taskdesk/taskdesk', '--no-sandbox', 'taskdesk://join?x'];
  const img = linux.restartPlan({ appImage: '/home/a/Downloads/Taskdesk-x86_64.AppImage', execPath: argv[0], argv, args: ['--no-sandbox'], pid: 4242 });
  assert.equal(img.command, '/bin/sh');
  assert.equal(img.args[0], '-c');
  assert.deepEqual(img.args.slice(2), ['taskdesk-restart', '4242', '/home/a/Downloads/Taskdesk-x86_64.AppImage', '--no-sandbox']);
  assert.equal(img.file, '/home/a/Downloads/Taskdesk-x86_64.AppImage', 'never the mount, which goes with this process');
  const deb = linux.restartPlan({ appImage: null, execPath: '/opt/Taskdesk/taskdesk', argv: ['/opt/Taskdesk/taskdesk', '--server=x'], pid: 7 });
  assert.deepEqual(deb.args.slice(2), ['taskdesk-restart', '7', '/opt/Taskdesk/taskdesk', '--server=x'], 'no args given: this process\'s own');
  assert.deepEqual(linux.restartPlan({ execPath: '/opt/Taskdesk/taskdesk', argv: ['/opt/Taskdesk/taskdesk', '--a'], args: [], pid: 7 }).rest, []);
});

test('restartPlan: the waiter starts the app only once the old process is gone, with its arguments unchanged', { skip: process.platform === 'win32' }, async () => {
  const { spawn, execFile } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-restart-'));
  const out = path.join(dir, 'started');
  const app = path.join(dir, 'app.sh');
  fs.writeFileSync(app, `#!/bin/sh\nprintf '%s\\n' "$@" > '${out}'\n`, { mode: 0o755 });
  const old = spawn('sleep', ['1']);
  const plan = linux.restartPlan({ execPath: app, args: ['--x', 'a b', 'taskdesk://join?k=1&t=2', '$HOME'], pid: old.pid });
  const t0 = Date.now();
  const oldGone = new Promise((r) => old.once('exit', () => r(Date.now())));
  await new Promise((r, j) => execFile(plan.command, plan.args, (err) => (err ? j(err) : r())));
  assert.ok(Date.now() - t0 >= 800, 'it waited for the old process');
  assert.ok((await oldGone) <= Date.now());
  assert.deepEqual(fs.readFileSync(out, 'utf8').trimEnd().split('\n'), ['--x', 'a b', 'taskdesk://join?k=1&t=2', '$HOME']);
});

test('restartApp: a detached waiter, then a normal quit with app.exit only as the fallback', () => {
  const calls = [];
  const app = { quit: () => calls.push('quit'), exit: (c) => calls.push(`exit ${c}`), relaunch: (o) => calls.push(['relaunch', o]) };
  const plan = linux.restartPlan({ appImage: '/h/T.AppImage', args: ['--a'], pid: 9 });
  let later = null;
  const spawned = [];
  linux.restartApp({ app, plan, spawn: (c, a, o) => (spawned.push([c, a, o]), { on() {}, unref: () => calls.push('unref') }), timer: (fn, ms) => ((later = [fn, ms]), null) });
  assert.equal(spawned[0][0], '/bin/sh');
  assert.equal(spawned[0][2].detached, true, 'its own session: a crash of this process cannot take it along');
  assert.deepEqual(calls, ['unref', 'quit'], 'no app.exit and no Electron relaunch on the way');
  assert.equal(later[1], linux.RESTART_GRACE_MS);
  later[0]();
  assert.equal(calls.at(-1), 'exit 0');

  const calls2 = [];
  const app2 = { quit: () => calls2.push('quit'), exit: () => {}, relaunch: (o) => calls2.push(o) };
  linux.restartApp({ app: app2, plan, spawn: () => { throw new Error('no sh'); }, timer: () => null });
  assert.deepEqual(calls2, [{ execPath: '/h/T.AppImage', args: ['--a'] }, 'quit'], 'no waiter: Electron\'s relaunch of the same file');
});

test('main.cjs restarts only through restart() (Linux: the waiter; Mac and Windows: relaunch + exit)', () => {
  const src = fs.readFileSync(path.join(__dirname, 'main.cjs'), 'utf8');
  const direct = src.split('\n').filter((l) => /app\.relaunch\(/.test(l));
  assert.equal(direct.length, 1, direct.join('\n'));
  assert.match(direct[0], /^\s+app\.relaunch\(\{ args \}\);$/);
  const body = src.slice(src.indexOf('function restart()'), src.indexOf('\n}\n', src.indexOf('function restart()')));
  // The new process never gets a taskdesk:// link or --server= of this run (platform.restartArgs, #2204).
  assert.match(body, /platform\.restartArgs\(process\.argv\.slice\(1\)\)/);
  assert.match(body, /if \(!LINUX\) \{\s+app\.relaunch\(\{ args \}\);\s+return void app\.exit\(0\);/);
  assert.match(body, /linux\.restartApp\(\{ app, plan: linux\.restartPlan\(\{ appImage: APPIMAGE, args \}\)/);
  assert.match(src, /setupLinux\(\{[^}]*restart: \(\) => restart\(\)/, 'the AppImage\'s Update Now restarts the same way');
});
