// write_whole (scripts/server/lib.sh), the shell side of writeFileAtomic: the server scripts' status and settings files
// are replaced whole (temp file beside the target, owner and mode before the rename), a failure or a stop in the middle
// leaves the old file and no temp file, a link at the target (also one to a folder) is replaced, not followed, and the
// owner reaches chown as an owner or as --reference=FILE. write_file, set_env and keep_setting write through it;
// write_file tells its caller in CHANGED whether it wrote, also at the end of a pipe.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { until } from '../server/testuntil.ts'

const LIB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'lib.sh')
const tmpDir = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-write-whole-')))

/** Runs `script` in bash with lib.sh sourced, `input` on its stdin. */
function sh(script, env = {}, input = '') {
  return spawnSync('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; ${script}`], {
    env: { PATH: process.env.PATH, ...env },
    input,
    encoding: 'utf8',
  })
}

const mode = f => fs.statSync(f).mode & 0o777

test('the content lands whole with its mode and group, and no temp file stays', () => {
  const dir = tmpDir()
  const f = path.join(dir, 'status.json')
  let r = sh('write_whole "$F" 0640 ":$(id -g)"', { F: f }, '{"state":"done"}\n')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(f, 'utf8'), '{"state":"done"}\n')
  assert.equal(mode(f), 0o640)
  assert.equal(fs.statSync(f).gid, os.userInfo().gid)
  r = sh('printf two | write_whole "$F" 0600', { F: f })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(f, 'utf8'), 'two')
  assert.equal(mode(f), 0o600)
  assert.deepEqual(fs.readdirSync(dir), ['status.json'])
})

test('a link at the file is replaced, never followed', () => {
  const dir = tmpDir()
  const elsewhere = path.join(dir, 'elsewhere')
  fs.writeFileSync(elsewhere, 'keep')
  const f = path.join(dir, 'status.json')
  fs.symlinkSync(elsewhere, f)
  const r = sh('write_whole "$F" 0644', { F: f }, 'new')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.lstatSync(f).isFile(), true)
  assert.equal(fs.readFileSync(f, 'utf8'), 'new')
  assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'keep')
})

test('a link to a folder at the file is replaced by the file, the folder stays as it was', () => {
  const dir = tmpDir()
  const folder = path.join(dir, 'folder')
  fs.mkdirSync(folder)
  const f = path.join(dir, 'status.json')
  fs.symlinkSync(folder, f)
  const r = sh('write_whole "$F" 0644', { F: f }, 'new')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.lstatSync(f).isFile(), true)
  assert.equal(fs.readFileSync(f, 'utf8'), 'new')
  assert.deepEqual(fs.readdirSync(folder), [])
  assert.deepEqual(fs.readdirSync(dir).sort(), ['folder', 'status.json'])
})

test('the owner as --reference=FILE takes the owner of FILE (mesh.sh gives the service its own file this way)', () => {
  const dir = tmpDir()
  const ref = path.join(dir, 'data')
  fs.mkdirSync(ref)
  const f = path.join(ref, 'mesh-join-keys.json')
  const r = sh('write_whole "$F" 0600 "--reference=$R"', { F: f, R: ref }, '{}\n')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(fs.readFileSync(f, 'utf8'), '{}\n')
  assert.equal(fs.statSync(f).gid, fs.statSync(ref).gid)
  assert.equal(mode(f), 0o600)
})

// What root runs: chown changes the open temp file (/proc/self/fd/3), with OWNER as an owner after `--` or as the
// option --reference=FILE before it. A stand-in chown keeps the arguments it got; the test needs no root.
test('as root: the exact chown call for user:group, :group and --reference=FILE; another option is refused', () => {
  const dir = tmpDir()
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const log = path.join(dir, 'chown.log')
  fs.writeFileSync(path.join(bin, 'chown'), `#!/usr/bin/env bash\n{ printf '%s\\n' "$@"; echo ---; } >>"$CHOWN_LOG"\n`, { mode: 0o755 })
  const out = path.join(dir, 'out')
  fs.mkdirSync(out)
  const f = path.join(out, 'x.conf')
  const env = { F: f, CHOWN_LOG: log, PATH: `${bin}:${process.env.PATH}` }
  for (const [owner, argv] of [
    ['root:root', ['--', 'root:root', '/proc/self/fd/3']],
    [':taskdesk', ['--', ':taskdesk', '/proc/self/fd/3']],
    [`--reference=${dir}`, [`--reference=${dir}`, '--', '/proc/self/fd/3']],
  ]) {
    fs.rmSync(log, { force: true })
    const r = sh('write_whole "$F" 0640 "$O"', { ...env, O: owner }, owner)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.readFileSync(log, 'utf8'), `${argv.join('\n')}\n---\n`, owner)
    assert.equal(fs.readFileSync(f, 'utf8'), owner)
    assert.equal(mode(f), 0o640)
  }
  fs.rmSync(log, { force: true })
  const r = sh('write_whole "$F" 0640 --from=root', env, 'no')
  assert.notEqual(r.status, 0)
  assert.equal(fs.existsSync(log), false, 'chown never runs')
  assert.equal(fs.readFileSync(f, 'utf8'), `--reference=${dir}`)
  assert.deepEqual(fs.readdirSync(out), ['x.conf'])
})

test('a write that fails leaves the old file and no temp file', () => {
  const dir = tmpDir()
  const f = path.join(dir, 'env')
  fs.writeFileSync(f, 'OLD=1\n', { mode: 0o600 })
  for (const [why, script] of [
    ['the content cannot be read', 'write_whole "$F" 0600 <"$D"'],
    ['the mode is wrong', 'write_whole "$F" 0999'],
    ['the owner is not there', 'write_whole "$F" 0600 nosuchuser-td:'],
    ['no mode', 'write_whole "$F" ""'],
  ]) {
    const r = sh(script, { F: f, D: dir }, 'NEW=1\n')
    assert.notEqual(r.status, 0, why)
    assert.equal(fs.readFileSync(f, 'utf8'), 'OLD=1\n', why)
    assert.deepEqual(fs.readdirSync(dir), ['env'], why)
  }
  const r = sh('write_whole "$F" 0644', { F: path.join(dir, 'no-folder', 'x') }, 'x')
  assert.notEqual(r.status, 0, 'a folder that is not there')
})

test('a stop in the middle of the write leaves the old file and no temp file', async () => {
  const dir = tmpDir()
  const f = path.join(dir, 'status.json')
  fs.writeFileSync(f, 'old')
  const child = spawn('bash', ['--norc', '-c', `set -euo pipefail; . "${LIB}"; { printf part; sleep 30; } | write_whole "$F" 0644`], {
    env: { PATH: process.env.PATH, F: f },
    detached: true,
    stdio: 'ignore',
  })
  await until('the temp file while it writes', () => fs.readdirSync(dir).length === 2, 5000)
  process.kill(-child.pid, 'SIGTERM')
  // The shell that ran it ends at once; the writer's own subshell removes its temp file a moment later.
  await until('the temp file removed', () => fs.readdirSync(dir).length === 1, 5000)
  assert.equal(fs.readFileSync(f, 'utf8'), 'old')
  assert.deepEqual(fs.readdirSync(dir), ['status.json'])
})

test('CHANGED reaches the caller after every write_file, also one at the end of a pipe, and is never left over', () => {
  const dir = tmpDir()
  const f = path.join(dir, 'etc', 'x.service')
  const own = `${os.userInfo().username}:${os.userInfo().gid}`
  const src = path.join(dir, 'src')
  fs.writeFileSync(src, 'b\n')
  // Each line as the callers write it (install-server.sh's socket unit, limits.sh's daemon.json, backup.sh's timer,
  // add-person.sh's drop-in): new content, the same again, other content, the same again, each time after a write
  // with the other answer; then install_copy.
  const r = sh(
    [
      'printf "a\\n" | write_file "$F" 0644 "$O"; echo "new=$CHANGED"',
      'printf "a\\n" | write_file "$F" 0644 "$O"; echo "same=$CHANGED"',
      '{ printf "b"; printf "\\n"; } | write_file "$F" 0644 "$O"; echo "other=$CHANGED"',
      'sed "s/x/x/" "$S" | write_file "$F" 0644 "$O"; echo "same=$CHANGED"',
      'write_file "$F" 0644 "$O" <<<"c"; echo "other=$CHANGED"',
      'printf "c\\n" | write_file "$F" 0644 "$O"; echo "same=$CHANGED"',
      'install_copy "$S" "$F" 0644 "$O"; echo "other=$CHANGED"',
      'install_copy "$S" "$F" 0644 "$O"; changed && echo changed=1 || echo changed=0',
    ].join('\n'),
    { F: f, O: own, S: src },
  )
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'new=1\nsame=0\nother=1\nsame=0\nother=1\nsame=0\nother=1\nchanged=0\n')
  assert.equal(fs.readFileSync(f, 'utf8'), 'b\n')
  // A dry run writes nothing and still tells the caller whether it would.
  const g = path.join(dir, 'dry.conf')
  const d = sh('printf "a\\n" | write_file "$F" >/dev/null; echo "dry=$CHANGED"', { F: g, DRY_RUN: '1' })
  assert.equal(d.status, 0, d.stderr)
  assert.equal(d.stdout, 'dry=1\n')
  assert.equal(fs.existsSync(g), false)
})

test('write_file and set_env write through it: the mode, only a changed file, the line replaced', () => {
  const dir = tmpDir()
  const unit = path.join(dir, 'etc', 'x.conf')
  const own = `${os.userInfo().username}:${os.userInfo().gid}`
  let r = sh('write_file "$F" 0640 "$O"; echo "changed=$CHANGED"; write_file "$F" 0640 "$O" <<<"a"; echo "changed=$CHANGED"', { F: unit, O: own }, 'a\n')
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, 'changed=1\nchanged=0\n')
  assert.equal(fs.readFileSync(unit, 'utf8'), 'a\n')
  assert.equal(mode(unit), 0o640)
  const env = path.join(dir, 'env')
  fs.writeFileSync(env, 'A=1\nKEY=old\n', { mode: 0o644 })
  r = sh('set_env "$F" KEY new', { F: env })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout, '', 'never prints the value')
  assert.equal(fs.readFileSync(env, 'utf8'), 'A=1\nKEY=new\n')
  assert.equal(mode(env), 0o600)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['env', 'etc'])
})
