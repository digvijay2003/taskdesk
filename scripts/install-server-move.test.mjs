// install-server.sh's Dreamshift move (docs/dreamshift-paths.md), its `dreamshift:move` block run for real in bash on a
// throwaway root (TASKDESK_TEST_ROOT) with systemctl and runuser stubbed: what stops, what moves (root: only /srv, /etc
// and /opt; each home as its person), what starts again, and the folders the rest of the install then uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'install-server.sh'), 'utf8');
const block = sh.slice(sh.indexOf('# dreamshift:move ('), sh.indexOf('# dreamshift:move end'));
// A gateway's unit (built, so the name is not read as an address).
const gw = (u) => ['taskdesk-gateway', `${u}.service`].join('@');
const roots = /^td_roots\(\) \{[\s\S]*?^\}$/m.exec(sh)[0];

function setup({ active = ['taskdesk', 'taskdesk-browser', gw('td-alice')], moved = false } = {}) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-move-')));
  const r = path.join(tmp, 'root');
  const put = (f, text = 'x') => (fs.mkdirSync(path.dirname(f), { recursive: true }), fs.writeFileSync(f, text));
  put(path.join(r, 'srv', 'taskdesk', 'data', 'tasks.json'), '[]');
  put(path.join(r, 'etc', 'taskdesk', 'env'), 'A=1');
  put(path.join(r, 'etc', 'taskdesk', 'people.allow'), 'td-alice\n');
  fs.mkdirSync(path.join(r, 'opt', 'taskdesk', 'kit', 'lib'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'kit', 'lib', 'dreamshift-paths.cjs'), path.join(r, 'opt', 'taskdesk', 'kit', 'lib', 'dreamshift-paths.cjs'));
  put(path.join(r, 'home', 'taskdesk', '.taskdesk', 'models', 'm'));
  put(path.join(r, 'home', 'td-alice', '.config', 'taskdesk', 'gateway.json'), '{}');
  if (moved) for (const d of ['srv', 'etc', 'opt']) {
    fs.renameSync(path.join(r, d, 'taskdesk'), path.join(r, d, 'dreamshift'));
    fs.symlinkSync('dreamshift', path.join(r, d, 'taskdesk'));
  }
  const bin = path.join(tmp, 'bin');
  const log = path.join(tmp, 'calls.log');
  fs.mkdirSync(bin);
  const activeFile = path.join(tmp, 'active');
  fs.writeFileSync(activeFile, active.join('\n') + '\n');
  // systemctl: is-active from the list, stop takes a unit off it, start puts it back; every call is logged.
  fs.writeFileSync(path.join(bin, 'systemctl'), `#!/usr/bin/env bash
echo "systemctl $*" >> ${JSON.stringify(log)}
case "$1" in
  is-active) grep -qxF -- "\${@: -1}" ${JSON.stringify(activeFile)} ;;
  stop) grep -vxF -- "$2" ${JSON.stringify(activeFile)} > ${JSON.stringify(activeFile)}.n; mv ${JSON.stringify(activeFile)}.n ${JSON.stringify(activeFile)} ;;
  start) echo "$2" >> ${JSON.stringify(activeFile)} ;;
  list-units) grep '^taskdesk-gateway@' ${JSON.stringify(activeFile)} | sed 's/$/ loaded active running x/' || true ;;
esac
`, { mode: 0o755 });
  // runuser -u USER -- CMD...: logs the user, runs CMD as the test's own user.
  fs.writeFileSync(path.join(bin, 'runuser'), `#!/usr/bin/env bash
echo "runuser $2" >> ${JSON.stringify(log)}
shift 3
exec "$@"
`, { mode: 0o755 });
  const run = (env = {}) => spawnSync('bash', ['-c', `set -euo pipefail
. "$ROOT/scripts/dreamshift-paths.sh"
info() { echo "info $*"; }; ok() { echo "ok $*"; }; warn() { echo "warn $*"; }
${roots}
td_roots
HOME_DIR="$TASKDESK_TEST_ROOT/home/taskdesk"
${block}
dreamshift_move
echo "MOVED_SERVER=$MOVED_SERVER BASE=$BASE DATA=$DATA ETC=$ETC KIT_DIR=$KIT_DIR"
`], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, ROOT, TASKDESK_TEST_ROOT: r, ...env } });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
  return { tmp, r, run, calls, active: () => fs.readFileSync(activeFile, 'utf8').trim().split('\n').filter(Boolean) };
}

test('install-server.sh: the server folders move with their units stopped, each home as its person; all start again', () => {
  const t = setup();
  try {
    const out = t.run();
    assert.equal(out.status, 0, out.stderr + out.stdout);
    for (const d of ['srv', 'etc', 'opt']) assert.equal(fs.readlinkSync(path.join(t.r, d, 'taskdesk')), 'dreamshift', d);
    assert.ok(fs.lstatSync(path.join(t.r, 'home', 'taskdesk', '.taskdesk')).isSymbolicLink());
    assert.ok(fs.lstatSync(path.join(t.r, 'home', 'td-alice', '.config', 'taskdesk')).isSymbolicLink());
    assert.equal(fs.readFileSync(path.join(t.r, 'home', 'td-alice', '.config', 'dreamshift', 'gateway.json'), 'utf8'), '{}');
    const calls = t.calls();
    const at = (c) => calls.indexOf(c);
    for (const u of ['taskdesk', 'taskdesk-browser', gw('td-alice')]) assert.ok(at(`systemctl stop ${u}`) >= 0, u);
    // The homes move as their people, after the units stopped; then the units start again, the service itself not
    // (the install restarts it next).
    // (Here every home belongs to the test's own user; on a server each one is its person's.)
    const runs = calls.map((c, i) => (c.startsWith('runuser ') ? i : -1)).filter((i) => i >= 0);
    assert.equal(runs.length, 2, calls.join('\n'));
    assert.ok(runs[0] > at(`systemctl stop ${gw('td-alice')}`));
    assert.ok(at('systemctl start taskdesk-browser') > runs[1]);
    assert.ok(at(`systemctl start ${gw('td-alice')}`) > 0);
    assert.equal(at('systemctl start taskdesk'), -1);
    assert.deepEqual(t.active().sort(), ['taskdesk-browser', gw('td-alice')]);
    // The rest of the install uses the folders' own names now (user_dir refuses a link).
    assert.match(out.stdout, new RegExp(`MOVED_SERVER=1 BASE=${t.r}/srv/dreamshift DATA=${t.r}/srv/dreamshift/data ETC=${t.r}/etc/dreamshift KIT_DIR=${t.r}/opt/dreamshift/kit`));

    // The next deploy: nothing to move, nothing stops; each person's run only looks for sessions.
    fs.writeFileSync(path.join(t.tmp, 'calls.log'), '');
    const again = t.run();
    assert.equal(again.status, 0, again.stderr);
    assert.ok(!t.calls().some((c) => c.startsWith('systemctl stop')), t.calls().join('\n'));
    assert.match(again.stdout, /MOVED_SERVER=0 BASE=\S+\/srv\/dreamshift /);
  } finally {
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

test('install-server.sh: only a person left to move stops the service and that person\'s gateway, not the browser', () => {
  const t = setup({ moved: true, active: ['taskdesk', 'taskdesk-browser', gw('td-alice'), gw('td-bob')] });
  try {
    const out = t.run();
    assert.equal(out.status, 0, out.stderr + out.stdout);
    const stops = t.calls().filter((c) => c.startsWith('systemctl stop'));
    // Both homes are left (the service user's has no gateway running); td-bob's gateway and the browser keep running.
    assert.deepEqual(stops, ['systemctl stop taskdesk', `systemctl stop ${gw('td-alice')}`]);
    assert.ok(fs.lstatSync(path.join(t.r, 'home', 'td-alice', '.config', 'taskdesk')).isSymbolicLink());
  } finally {
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

test('install-server.sh: TASKDESK_MOVE_PATHS=0 moves and stops nothing', () => {
  const t = setup();
  try {
    const out = t.run({ TASKDESK_MOVE_PATHS: '0' });
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(t.calls(), []);
    assert.ok(!fs.lstatSync(path.join(t.r, 'srv', 'taskdesk')).isSymbolicLink());
    assert.match(out.stdout, /MOVED_SERVER=0 BASE=\S+\/srv\/taskdesk /);
  } finally {
    fs.rmSync(t.tmp, { recursive: true, force: true });
  }
});

// #5175: the command links made before the folder move point into /opt/taskdesk/kit; after it $KIT_DIR is
// /opt/dreamshift/kit. Such a link is still ours: set to the new name, no warning. A file of somebody else's stays.
const cmdBlock = sh.slice(sh.indexOf('# dreamshift:cmd-links ('), sh.indexOf('# dreamshift:cmd-links end'));
function runCmdLinks(r, { today = '20261219' } = {}) {
  return spawnSync('bash', ['-c', `set -euo pipefail
. "$ROOT/scripts/dreamshift-paths.sh"
warn() { echo "warn $*"; }
${roots}
td_roots
${cmdBlock}
`], { encoding: 'utf8', env: { PATH: process.env.PATH, ROOT, TASKDESK_TEST_ROOT: r, TASKDESK_COMPAT_TODAY: today } });
}

test('install-server.sh: a command link from before the folder move is ours and points at the moved kit (#5175)', () => {
  const t = setup({ moved: true });
  try {
    const bin = path.join(t.r, 'usr', 'local', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    for (const c of ['dreamshift', 'taskdesk']) fs.symlinkSync(path.join(t.r, 'opt', 'taskdesk', 'kit', 'bin', c), path.join(bin, c));
    const out = runCmdLinks(t.r);
    assert.equal(out.status, 0, out.stderr + out.stdout);
    assert.doesNotMatch(out.stdout, /warn/);
    for (const c of ['dreamshift', 'taskdesk']) assert.equal(fs.readlinkSync(path.join(bin, c)), path.join(t.r, 'opt', 'dreamshift', 'kit', 'bin', c), c);
    // After the compatibility date the old name's link goes, also when it still points into /opt/taskdesk/kit.
    fs.unlinkSync(path.join(bin, 'taskdesk'));
    fs.symlinkSync(path.join(t.r, 'opt', 'taskdesk', 'kit', 'bin', 'taskdesk'), path.join(bin, 'taskdesk'));
    assert.equal(runCmdLinks(t.r, { today: '20270701' }).status, 0);
    assert.equal(fs.lstatSync(path.join(bin, 'taskdesk'), { throwIfNoEntry: false }), undefined);
  } finally { fs.rmSync(t.tmp, { recursive: true, force: true }); }
});

test('install-server.sh: a dreamshift command that is not our link stays, with a warning; a missing one is made', () => {
  const t = setup({ moved: true });
  try {
    const bin = path.join(t.r, 'usr', 'local', 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'dreamshift'), '#!/bin/sh\n');
    const out = runCmdLinks(t.r);
    assert.equal(out.status, 0, out.stderr + out.stdout);
    assert.match(out.stdout, /warn .*dreamshift is not Dreamshift's/);
    assert.equal(fs.readFileSync(path.join(bin, 'dreamshift'), 'utf8'), '#!/bin/sh\n');
    fs.unlinkSync(path.join(bin, 'dreamshift'));
    assert.equal(runCmdLinks(t.r).status, 0);
    assert.equal(fs.readlinkSync(path.join(bin, 'dreamshift')), path.join(t.r, 'opt', 'dreamshift', 'kit', 'bin', 'dreamshift'));
  } finally { fs.rmSync(t.tmp, { recursive: true, force: true }); }
});
