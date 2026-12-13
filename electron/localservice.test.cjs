const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const L = require('./localservice.cjs');

const RES = '/Applications/Taskdesk.app/Contents/Resources';
const bundle = L.bundleOf(RES, () => true);

test('bundleOf finds the service in the resources, else null', () => {
  assert.deepEqual(bundle, {
    root: `${RES}/service`,
    node: `${RES}/service/runtime/bin/node`,
    bin: `${RES}/service/bin`,
    index: `${RES}/service/server/index.ts`,
  });
  assert.equal(L.bundleOf(RES, (p) => !p.endsWith('/node')), null);
  assert.equal(L.bundleOf(RES, () => false), null);
  assert.equal(L.bundleOf(undefined), null);
});

test('portOf reads the port of the address', () => {
  assert.equal(L.portOf('http://127.0.0.1:5270'), 5270);
  assert.equal(L.portOf('http://127.0.0.1:5391'), 5391);
  assert.equal(L.portOf('not a url'), 5270);
});

test('serviceEnv: the app’s Node and kit first, ~/.local/bin for Claude Code, no sockets of another service', () => {
  const env = L.serviceEnv({
    bundle,
    home: '/Users/alice',
    version: '1.2.3',
    platform: 'darwin',
    base: { TASKDESK_SOCKET: '/run/x.sock', TASKDESK_ADMIN_SOCKET: '/run/y.sock', ELECTRON_RUN_AS_NODE: '1', LANG: 'de_DE.UTF-8', TASKDESK_DATA: '/tmp/td', SHELL: '/bin/bash' },
    helpers: { guard: `${RES}/service/bin/taskdesk-guard`, speech: `${RES}/service/bin/taskdesk-applespeech` },
  });
  assert.equal(env.PATH.split(':')[0], `${RES}/service/runtime/bin`);
  assert.equal(env.PATH.split(':')[1], `${RES}/service/bin`);
  assert.equal(env.PATH.split(':')[2], '/Users/alice/.local/bin');
  assert.ok(env.PATH.includes('/opt/homebrew/bin'));
  assert.equal(env.TASKDESK_SOCKET, undefined);
  assert.equal(env.TASKDESK_ADMIN_SOCKET, undefined);
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.TASKDESK_DESKTOP, '1.2.3');
  assert.equal(env.TASKDESK_PORT, undefined);
  assert.equal(env.TASKDESK_DATA, '/tmp/td');
  assert.equal(env.LANG, 'de_DE.UTF-8');
  assert.equal(env.SHELL, '/bin/bash');
  assert.equal(env.HOME, '/Users/alice');
  assert.equal(env.TASKDESK_GUARD_HELPER, `${RES}/service/bin/taskdesk-guard`);
  assert.equal(env.TASKDESK_APPLE_SPEECH_BIN, `${RES}/service/bin/taskdesk-applespeech`);
  const linux = L.serviceEnv({ bundle, home: '/home/alice', port: 5391, version: '1.2.3', platform: 'linux', base: { DISPLAY: ':0' } });
  assert.equal(linux.TASKDESK_PORT, '5391');
  assert.equal(linux.DISPLAY, ':0');
  assert.equal(linux.SHELL, '/bin/bash');
  assert.ok(!linux.PATH.includes('homebrew'));
});

test('launchdPlist: install.sh’s job, run by the app’s own Node, marked as the app’s', () => {
  const env = L.serviceEnv({ bundle, home: '/Users/alice', version: '1.2.3', platform: 'darwin' });
  const p = L.launchdPlist({ bundle, env, home: '/Users/alice' });
  assert.match(p, /<key>AssociatedBundleIdentifiers<\/key><array><string>dev.taskdesk.app<\/string><\/array>/, "Login Items name the job Taskdesk, not the node binary's signer");
  assert.match(p, /<key>Label<\/key><string>dev\.taskdesk\.service<\/string>/);
  assert.match(p, /<string>\/Applications\/Taskdesk\.app\/Contents\/Resources\/service\/runtime\/bin\/node<\/string><string>\/Applications\/Taskdesk\.app\/Contents\/Resources\/service\/server\/index\.ts<\/string>/);
  assert.match(p, /<key>TASKDESK_DESKTOP<\/key><string>1\.2\.3<\/string>/);
  assert.match(p, /<key>KeepAlive<\/key><true\/>/);
  assert.match(p, /\/Users\/alice\/\.taskdesk\/service\.log/);
  // XML-escaped values.
  const odd = L.launchdPlist({ bundle, env: { A: 'x<&>y' }, home: '/Users/alice' });
  assert.match(odd, /x&lt;&amp;&gt;y/);
});

test('plistAction never touches install.sh’s plist, rewrites the app’s own when it changed', () => {
  const env = L.serviceEnv({ bundle, home: '/Users/alice', version: '1.2.3', platform: 'darwin' });
  const want = L.launchdPlist({ bundle, env, home: '/Users/alice' });
  const older = L.launchdPlist({ bundle, env: { ...env, TASKDESK_DESKTOP: '1.2.2' }, home: '/Users/alice' });
  assert.equal(L.plistAction(null, want), 'write');
  assert.equal(L.plistAction('', want), 'write');
  assert.equal(L.plistAction(want, want), 'same');
  assert.equal(L.plistAction(older, want), 'write');
  assert.equal(L.plistAction(want, older), 'newer');
  const installSh = '<plist><dict><key>Label</key><string>dev.taskdesk.service</string><key>ProgramArguments</key><array><string>/opt/homebrew/bin/node</string><string>/Users/alice/.taskdesk/app/server/index.ts</string></array></dict></plist>';
  assert.equal(L.plistAction(installSh, want), 'foreign');
});

test('macWhere: launchd only from a lasting place', () => {
  assert.equal(L.macWhere('/Applications/Taskdesk.app'), 'launchd');
  assert.equal(L.macWhere('/Users/alice/Applications/Taskdesk.app'), 'launchd');
  assert.equal(L.macWhere('/Volumes/Taskdesk/Taskdesk.app'), 'child');
  assert.equal(L.macWhere('/private/var/folders/x/AppTranslocation/ABC/d/Taskdesk.app'), 'child');
});

test('mayRestart waits between starts and never while quitting', () => {
  assert.equal(L.mayRestart({ quitting: false, lastStart: 0, now: 100_000 }), true);
  assert.equal(L.mayRestart({ quitting: false, lastStart: 95_000, now: 100_000 }), false);
  assert.equal(L.mayRestart({ quitting: true, lastStart: 0, now: 100_000 }), false);
});

function fakeFs(files = {}) {
  return {
    files,
    existsSync: (p) => p in files,
    readFileSync: (p) => {
      if (!(p in files)) throw new Error('ENOENT');
      return files[p];
    },
    writeFileSync: (p, t) => (files[p] = t),
    renameSync: (a, b) => ((files[b] = files[a]), delete files[a]),
    mkdirSync: () => {},
    openSync: () => 9,
    fchmodSync: () => {},
    closeSync: () => {},
  };
}

// launchctl as launchd answers it: print fails for a job that is not loaded, a bootout removes the job (after `linger`
// more prints: launchd tears it down a while), a bootstrap fails `eio` times with "5: Input/output error".
function fakeLaunchctl({ loaded = false, linger = 0, eio = 0 } = {}) {
  const calls = [];
  const st = { loaded, linger, eio };
  const execFile = (cmd, a, cb) => {
    calls.push(a[0]);
    let err = null;
    if (a[0] === 'print') {
      if (st.going > 0) st.going -= 1;
      else if (st.going === 0) (st.loaded = false, (st.going = undefined));
      if (!st.loaded) err = new Error('Could not find service');
    } else if (a[0] === 'bootout') {
      if (st.linger) st.going = st.linger;
      else st.loaded = false;
    } else if (a[0] === 'bootstrap') {
      if (st.eio > 0 || st.going !== undefined) (st.eio -= 1, (err = new Error('Bootstrap failed: 5: Input/output error')));
      else st.loaded = true;
    }
    cb && cb(err);
  };
  return { execFile, calls, st };
}
const noWait = async () => {};

test('start on a Mac in /Applications writes the job and loads it again; install.sh’s job stays', async () => {
  const calls = [];
  const lc = fakeLaunchctl();
  const execFile = (cmd, args, cb) => (calls.push([cmd, ...args].join(' ')), lc.execFile(cmd, args, cb));
  const fsx = fakeFs();
  const r = L.start({ bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/Users/alice', platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: {}, uid: 501, deps: { execFile, wait: noWait, spawn: () => assert.fail('no child'), log: () => {}, fs: fsx, fetchOk: async () => false } });
  assert.equal(r.mode, 'launchd');
  await new Promise((res) => setImmediate(res));
  assert.match(fsx.files['/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist'], /TASKDESK_DESKTOP/);
  assert.deepEqual(calls, ['launchctl bootout gui/501/dev.taskdesk.service', 'launchctl print gui/501/dev.taskdesk.service', 'launchctl bootstrap gui/501 /Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist', 'launchctl kickstart gui/501/dev.taskdesk.service']);

  const theirs = fakeFs({ '/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist': '<plist>install.sh</plist>' });
  const calls2 = [];
  const r2 = L.start({ bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/Users/alice', platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: {}, uid: 501, deps: { execFile: (...a) => calls2.push(a), spawn: () => assert.fail('no child'), log: () => {}, fs: theirs, fetchOk: async () => false } });
  assert.equal(r2.mode, 'install.sh');
  assert.equal(theirs.files['/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist'], '<plist>install.sh</plist>');
  assert.equal(calls2.length, 0);
});

test('no launchd job while a service someone runs by hand answers on the port; written once it is gone', async () => {
  const plist = '/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist';
  const calls = [];
  const fsx = fakeFs();
  let answers = true;
  const lc = fakeLaunchctl();
  const r = L.start({ bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/Users/alice', platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: {}, uid: 501, deps: { execFile: (cmd, a, cb) => (calls.push(a[0]), lc.execFile(cmd, a, cb)), wait: noWait, spawn: () => assert.fail('no child'), log: () => {}, fs: fsx, fetchOk: async () => answers } });
  await new Promise((res) => setImmediate(res));
  assert.equal(fsx.files[plist], undefined);
  assert.equal(calls.length, 0);
  answers = false;
  await r.retry();
  assert.match(fsx.files[plist], /TASKDESK_DESKTOP/);
  assert.deepEqual(calls, ['bootout', 'print', 'bootstrap', 'kickstart']);
});

test('start on Linux runs a child, unless a service already answers; stop ends it', async () => {
  const kids = [];
  const spawn = (cmd, args, opts) => {
    const c = new EventEmitter();
    c.pid = 4242;
    c.killed = null;
    c.kill = (s) => (c.killed = s);
    kids.push({ cmd, args, opts, c });
    return c;
  };
  const r = L.start({ bundle, url: 'http://127.0.0.1:5391', version: '1.2.3', home: '/home/alice', platform: 'linux', env: { TASKDESK_SOCKET: '/x' }, deps: { spawn, execFile: () => assert.fail('no launchd'), log: () => {}, fs: fakeFs(), fetchOk: async () => false } });
  await new Promise((res) => setImmediate(res));
  assert.equal(r.mode, 'child');
  assert.equal(kids.length, 1);
  assert.equal(kids[0].cmd, bundle.node);
  assert.deepEqual(kids[0].args, [bundle.index]);
  assert.equal(kids[0].opts.env.TASKDESK_PORT, '5391');
  assert.equal(kids[0].opts.env.TASKDESK_SOCKET, undefined);
  r.stop();
  assert.equal(kids[0].c.killed, 'SIGTERM');

  const none = [];
  L.start({ bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/home/alice', platform: 'linux', env: {}, deps: { spawn: (...a) => none.push(a), execFile: () => {}, log: () => {}, fs: fakeFs(), fetchOk: async () => true } });
  await new Promise((res) => setImmediate(res));
  assert.equal(none.length, 0);
});

test('Linux opens a loopback listener only when it belongs to its own user', () => {
  const row = (address, uid, state = '0A') => `0: ${address}:1496 00000000:0000 ${state} 0:0 00:0 0 ${uid} 0 1245`;
  const tables = (rows, ipv6 = []) => (file) => ['sl local_address rem_address st', ...(file.endsWith('tcp6') ? ipv6 : rows)].join('\n');
  assert.equal(L.ownsListener(5270, 1000, tables([row('0100007F', 1000)])), true);
  assert.equal(L.ownsListener(5270, 1000, tables([row('0100007F', 1001)])), false);
  assert.equal(L.ownsListener(5270, 1000, tables([row('0100007F', 1000, '01')])), false);
  assert.equal(L.ownsListener(5270, 1000, tables([row('0100007F', 1000)], [row('00000000000000000000000000000000', 1001)])), false);
  assert.equal(L.ownsListener(5270, 1000, tables([], [row('00000000000000000000000001000000', 1000)])), true);
});

test('a bundled Mac service is replaced only once its tasks are idle', async () => {
  const plist = '/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist';
  const env = L.serviceEnv({ bundle, home: '/Users/alice', version: '1.2.2', platform: 'darwin' });
  const old = L.launchdPlist({ bundle, env, home: '/Users/alice' });
  const fs = fakeFs({ [plist]: old });
  const calls = [];
  const lc = fakeLaunchctl({ loaded: true });
  let idle = false;
  const r = L.start({
    bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/Users/alice', platform: 'darwin',
    appPath: '/Applications/Taskdesk.app', env: {}, uid: 501,
    deps: { execFile: (cmd, args, cb) => { calls.push([cmd, ...args]); lc.execFile(cmd, args, cb); }, wait: noWait, spawn: () => assert.fail('no child'),
      log: () => {}, fs, fetchOk: async () => true, canReplace: async () => idle },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fs.files[plist], old);
  assert.equal(calls.length, 0);
  idle = true;
  await r.retry();
  assert.match(fs.files[plist], /<string>1\.2\.3<\/string>/);
  assert.deepEqual(calls.map((c) => c[1]), ['bootout', 'print', 'bootstrap', 'kickstart']);
  await r.retry();
  assert.equal(calls.length, 4);
});

test('a launchd load that failed is tried again: by retry() and at the next start with the same plist on disk', async () => {
  const plist = '/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist';
  const args = { bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/Users/alice', platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: {}, uid: 501 };
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const lc = fakeLaunchctl({ eio: 99 });
  const calls = lc.calls;
  // First start: the plist is written, every bootstrap fails (launchd keeps failing): five tries, then it gives up.
  const fs = fakeFs();
  const r = L.start({ ...args, deps: { execFile: lc.execFile, wait: noWait, spawn: () => assert.fail('no child'), log: () => {}, fs, fetchOk: async () => false } });
  for (let i = 0; i < 20; i++) await tick();
  assert.deepEqual(calls, ['bootout', 'print', ...Array(5).fill(['bootstrap', 'print']).flat()]);
  // The start page's retry loads it once launchd works again.
  lc.st.eio = 0;
  const n = calls.length;
  await r.retry();
  assert.deepEqual(calls.slice(n), ['print', 'bootstrap', 'kickstart']);
  await r.retry();
  assert.equal(calls.length, n + 3);

  // Next app start with the desired plist already on disk and no loaded job: it is loaded, not skipped as "same".
  const calls2 = [];
  const exec2 = (cmd, a, cb) => (calls2.push(a[0]), cb && cb(a[0] === 'print' ? new Error('not loaded') : null));
  const fs2 = fakeFs({ [plist]: fs.files[plist] });
  L.start({ ...args, deps: { execFile: exec2, wait: noWait, spawn: () => assert.fail('no child'), log: () => {}, fs: fs2, fetchOk: async () => false } });
  await tick();
  assert.deepEqual(calls2, ['print', 'bootstrap', 'kickstart']);

  // Same plist and the job is loaded: nothing to do.
  const calls3 = [];
  L.start({ ...args, deps: { execFile: (cmd, a, cb) => (calls3.push(a[0]), cb && cb(null)), spawn: () => assert.fail('no child'), log: () => {}, fs: fakeFs({ [plist]: fs.files[plist] }), fetchOk: async () => false } });
  await tick();
  assert.deepEqual(calls3, ['print']);
});

test('shouldStart: the app\'s own address always; a Mac with a server too, at app start, without a window (#879)', () => {
  const srv = 'http://127.0.0.1:5270';
  assert.equal(L.shouldStart({ bundle, selfService: true, platform: 'linux' }), true);
  assert.equal(L.shouldStart({ bundle, selfService: true, platform: 'darwin' }), true);
  assert.equal(L.shouldStart({ bundle, selfService: false, platform: 'darwin', privateUrl: srv }), true, 'the Mac\'s link to the server runs in it');
  assert.equal(L.shouldStart({ bundle, selfService: false, platform: 'darwin', privateUrl: null }), false, 'no server and not its own address: nothing');
  assert.equal(L.shouldStart({ bundle, selfService: false, platform: 'darwin', privateUrl: srv, smoke: true }), false, 'the smoke test makes no launchd job');
  assert.equal(L.shouldStart({ bundle, selfService: false, platform: 'linux', privateUrl: srv }), false, 'Linux: the link runs inside the app');
  assert.equal(L.shouldStart({ bundle: null, selfService: true, platform: 'darwin' }), false, 'a build without the service');
});

test('an app update swaps the launchd job: it waits until launchd let the old job go and tries a failed bootstrap again (#1422)', async () => {
  const plist = '/Users/alice/Library/LaunchAgents/dev.taskdesk.service.plist';
  const env = L.serviceEnv({ bundle, home: '/Users/alice', version: '1.2.2', platform: 'darwin' });
  const fs = fakeFs({ [plist]: L.launchdPlist({ bundle, env, home: '/Users/alice' }) });
  // The old job stays for two more prints after the bootout; the first bootstrap after it still fails with EIO.
  const lc = fakeLaunchctl({ loaded: true, linger: 2, eio: 1 });
  const logs = [];
  const waits = [];
  const r = L.start({
    bundle, url: 'http://127.0.0.1:5270', version: '1.2.3', home: '/Users/alice', platform: 'darwin', appPath: '/Applications/Taskdesk.app', env: {}, uid: 501,
    deps: { execFile: lc.execFile, wait: async (ms) => waits.push(ms), spawn: () => assert.fail('no child'), log: (m) => logs.push(m), fs, fetchOk: async () => true, canReplace: async () => true },
  });
  // The start itself swaps the outdated job (no task works); keepServiceLoaded sees busy() meanwhile.
  assert.equal(r.busy(), true);
  for (let i = 0; i < 30 && r.busy(); i++) await new Promise((res) => setImmediate(res));
  assert.deepEqual(lc.calls, ['bootout', 'print', 'print', 'print', 'bootstrap', 'print', 'bootstrap', 'kickstart']);
  assert.equal(lc.st.loaded, true);
  assert.deepEqual(waits, [250, 250, 1000]);
  assert.ok(logs.includes('launchd: loaded'));
  assert.equal(r.busy(), false);
});
