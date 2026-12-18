// TASKDESK_* also as DREAMSHIFT_* (lib/envalias.cjs, its Electron copy and the bash twin scripts/envalias.sh): the
// same scenarios through all of them, the new name winning, and a child's override of the old name still holding.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(import.meta.url)
const { MARK, mirrorEnv, newName, tag } = require('../lib/envalias.cjs')

/** The env after one mirror in a child that inherited `parent` (already mirrored) and then changed `change`. */
const child = (parent, change) => {
  const env = { ...parent }
  for (const [k, v] of Object.entries(change)) if (v === undefined) delete env[k]; else env[k] = v
  return env
}
const mirrored = env => {
  const e = { ...env }
  mirrorEnv(e)
  return e
}
const only = env => Object.fromEntries(Object.entries(env).filter(([k]) => /^(TASKDESK|DREAMSHIFT)_./.test(k)).sort())

/** [name, env before, the TASKDESK_/DREAMSHIFT_ variables after]. */
const PARENT = mirrored({ TASKDESK_DATA: '/srv/taskdesk/data', TASKDESK_SOCKET: '/run/taskdesk/s', DREAMSHIFT_PORT: '5270' })
const SCENARIOS = [
  ['only the old name: the new one is added', { TASKDESK_PORT: '5271' }, { DREAMSHIFT_PORT: '5271', TASKDESK_PORT: '5271' }],
  ['only the new name: the old one is added', { DREAMSHIFT_DATA: '/tmp/ds' }, { DREAMSHIFT_DATA: '/tmp/ds', TASKDESK_DATA: '/tmp/ds' }],
  ['both differ, nothing recorded: the new name wins', { TASKDESK_PORT: '5271', DREAMSHIFT_PORT: '5272' }, { DREAMSHIFT_PORT: '5272', TASKDESK_PORT: '5272' }],
  ['both the same', { TASKDESK_MODE: 'server', DREAMSHIFT_MODE: 'server' }, { DREAMSHIFT_MODE: 'server', TASKDESK_MODE: 'server' }],
  ['an empty value is a value', { DREAMSHIFT_REPORT_URL: '' }, { DREAMSHIFT_REPORT_URL: '', TASKDESK_REPORT_URL: '' }],
  ['values with spaces, quotes and new lines', { DREAMSHIFT_X: "a b 'c' \"d\"\n$e" }, { DREAMSHIFT_X: "a b 'c' \"d\"\n$e", TASKDESK_X: "a b 'c' \"d\"\n$e" }],
  ['a child overrides the old name only: the old name wins', child(PARENT, { TASKDESK_DATA: '/tmp/td-test' }),
    { DREAMSHIFT_DATA: '/tmp/td-test', DREAMSHIFT_PORT: '5270', DREAMSHIFT_SOCKET: '/run/taskdesk/s', TASKDESK_DATA: '/tmp/td-test', TASKDESK_PORT: '5270', TASKDESK_SOCKET: '/run/taskdesk/s' }],
  ['a child overrides the new name only: the new name wins', child(PARENT, { DREAMSHIFT_PORT: '5275' }),
    { DREAMSHIFT_DATA: '/srv/taskdesk/data', DREAMSHIFT_PORT: '5275', DREAMSHIFT_SOCKET: '/run/taskdesk/s', TASKDESK_DATA: '/srv/taskdesk/data', TASKDESK_PORT: '5275', TASKDESK_SOCKET: '/run/taskdesk/s' }],
  ['a child changes both: the new name wins', child(PARENT, { TASKDESK_PORT: '1', DREAMSHIFT_PORT: '2' }),
    { DREAMSHIFT_DATA: '/srv/taskdesk/data', DREAMSHIFT_PORT: '2', DREAMSHIFT_SOCKET: '/run/taskdesk/s', TASKDESK_DATA: '/srv/taskdesk/data', TASKDESK_PORT: '2', TASKDESK_SOCKET: '/run/taskdesk/s' }],
  ['env -u TASKDESK_SOCKET removes both names', child(PARENT, { TASKDESK_SOCKET: undefined }),
    { DREAMSHIFT_DATA: '/srv/taskdesk/data', DREAMSHIFT_PORT: '5270', TASKDESK_DATA: '/srv/taskdesk/data', TASKDESK_PORT: '5270' }],
  ['env -u DREAMSHIFT_PORT removes both names', child(PARENT, { DREAMSHIFT_PORT: undefined }),
    { DREAMSHIFT_DATA: '/srv/taskdesk/data', DREAMSHIFT_SOCKET: '/run/taskdesk/s', TASKDESK_DATA: '/srv/taskdesk/data', TASKDESK_SOCKET: '/run/taskdesk/s' }],
  ['one name removed but the other one changed: the changed one stays', child(PARENT, { TASKDESK_SOCKET: undefined, DREAMSHIFT_SOCKET: '/tmp/s' }),
    { DREAMSHIFT_DATA: '/srv/taskdesk/data', DREAMSHIFT_PORT: '5270', DREAMSHIFT_SOCKET: '/tmp/s', TASKDESK_DATA: '/srv/taskdesk/data', TASKDESK_PORT: '5270', TASKDESK_SOCKET: '/tmp/s' }],
  ['other variables are left alone', { PATH: '/usr/bin', TASKDESKX: '1', DREAMSHIFT_: '2', TASKDESK_: '3' }, {}],
]

test('mirrorEnv: the scenarios', () => {
  for (const [name, env, want] of SCENARIOS) assert.deepEqual(only(mirrored(env)), want, name)
})

test('mirrorEnv: the record follows the values, and a second run changes nothing', () => {
  const e = mirrored({ TASKDESK_B: 'b', DREAMSHIFT_A: 'a' })
  assert.equal(e[MARK], `A:${tag('a')},B:${tag('b')}`)
  const again = { ...e }
  assert.deepEqual(mirrorEnv(again), [])
  assert.deepEqual(again, e)
  const none = { [MARK]: 'A:12345678', PATH: '/bin' }
  mirrorEnv(none)
  assert.deepEqual(none, { PATH: '/bin' })
})

test('mirrorEnv: reports the names set on purpose to different values', () => {
  assert.deepEqual(mirrorEnv({ TASKDESK_PORT: '1', DREAMSHIFT_PORT: '2', TASKDESK_DATA: 'x', DREAMSHIFT_DATA: 'x' }), ['PORT'])
  assert.deepEqual(mirrorEnv(child(PARENT, { TASKDESK_DATA: '/tmp/x' })), [])
  assert.deepEqual(mirrorEnv(child(PARENT, { TASKDESK_PORT: '1', DREAMSHIFT_PORT: '2' })), ['PORT'])
})

test('mirrorEnv: works on process.env itself', () => {
  const saved = { ...process.env }
  try {
    delete process.env.TASKDESK_ENVALIAS_T
    process.env.DREAMSHIFT_ENVALIAS_T = 'v'
    mirrorEnv()
    assert.equal(process.env.TASKDESK_ENVALIAS_T, 'v')
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]
    Object.assign(process.env, saved)
  }
})

test('newName', () => {
  assert.equal(newName('TASKDESK_DATA'), 'DREAMSHIFT_DATA')
  assert.equal(newName('PATH'), 'PATH')
})

test('the desktop app carries a byte-identical copy', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, 'electron', 'envalias.cjs'), 'utf8'), fs.readFileSync(path.join(ROOT, 'kit', 'lib', 'envalias.cjs'), 'utf8'))
})

/** The env after scripts/envalias.sh (or bootstrap.sh's copy of the function) ran in bash with `env`. */
function bashMirror(env, script = path.join(ROOT, 'scripts', 'envalias.sh')) {
  const r = spawnSync('/bin/bash', ['-c', '. "$1"; dreamshift_env_mirror; env -0', 'x', script], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const out = {}
  for (const line of r.stdout.split('\0')) {
    const i = line.indexOf('=')
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1)
  }
  return out
}

test('scripts/envalias.sh: the same scenarios and the same record', () => {
  for (const [name, env, want] of SCENARIOS) {
    const out = bashMirror(env)
    assert.deepEqual(only(out), want, name)
    assert.equal(out[MARK], mirrored(env)[MARK], `${name}: record`)
  }
})

test('scripts/bootstrap.sh carries the same function (it is downloaded on its own)', () => {
  const fn = text => {
    const m = /^dreamshift_env_mirror\(\) \{\n[\s\S]*?^\}\n/m.exec(text)
    assert.ok(m, 'function not found')
    return m[0]
  }
  const boot = fs.readFileSync(path.join(ROOT, 'scripts', 'bootstrap.sh'), 'utf8')
  assert.equal(fn(boot), fn(fs.readFileSync(path.join(ROOT, 'scripts', 'envalias.sh'), 'utf8')))
  assert.match(boot, /^dreamshift_env_mirror$/m, 'bootstrap.sh runs it')
})

test('every shell entry point and process start runs the mirror', () => {
  for (const f of ['scripts/server/lib.sh', 'scripts/install-server.sh', 'scripts/update-server.sh', 'scripts/install.sh', 'scripts/update-mac.sh', 'scripts/person-gateway.sh']) {
    assert.match(fs.readFileSync(path.join(ROOT, f), 'utf8'), /envalias\.sh"?\s*(?:\n|;|&&)[\s\S]*?dreamshift_env_mirror/, f)
  }
  assert.match(fs.readFileSync(path.join(ROOT, 'server', 'index.ts'), 'utf8'), /^import '\.\/envalias\.ts';/m)
  assert.match(fs.readFileSync(path.join(ROOT, 'electron', 'main.cjs'), 'utf8'), /require\('\.\/envalias\.cjs'\)\.mirrorEnv\(\)/)
  assert.match(fs.readFileSync(path.join(ROOT, 'kit', 'bin', 'dreamshift'), 'utf8'), /^import '\.\.\/lib\/envstart\.mjs'/m)
})
