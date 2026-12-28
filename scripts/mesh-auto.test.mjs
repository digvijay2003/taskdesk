// scripts/server/mesh-auto.sh: update-server.sh puts a server without its Dreamshift network on it by itself. When it
// runs mesh.sh (no network, due, port 443 free, a public IPv4) and what it leaves in mesh.json for the app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'mesh-auto.sh')
const NOW = 1_800_000_000

function setup({ env = '', mesh = 'ok', ss = '', ip = '192.0.2.10', prev = null, commit = 'c2' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mesh-auto-'))
  const bin = path.join(dir, 'bin')
  const state = path.join(dir, 'state')
  fs.mkdirSync(bin)
  fs.mkdirSync(state)
  fs.mkdirSync(path.join(dir, 'systemd'))
  fs.writeFileSync(path.join(dir, 'env'), env)
  fs.writeFileSync(path.join(dir, 'deployed'), commit)
  if (prev) fs.writeFileSync(path.join(state, 'mesh.json'), JSON.stringify(prev))
  const meshSh = path.join(dir, 'mesh.sh')
  const fail = mesh === 'ok' ? 'exit 0' : `printf '  \\033[31m✗\\033[0m %s\\n' '${mesh}' >&2; exit 1`
  fs.writeFileSync(meshSh, `#!/usr/bin/env bash\necho ran >>"${dir}/ran"\n${fail}\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'ss'), `#!/usr/bin/env bash\n${ss ? `printf '%s\\n' '${ss}'` : ''}\n`, { mode: 0o755 })
  const route = ip ? `1.1.1.1 via 192.0.2.1 dev eth0 src ${ip} uid 0` : ''
  fs.writeFileSync(path.join(bin, 'ip'), `#!/usr/bin/env bash\n${route ? `printf '%s\\n' '${route}'` : 'exit 1'}\n`, { mode: 0o755 })
  return { dir, state }
}

function run(t, args = [], extra = {}) {
  const r = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${path.join(t.dir, 'bin')}:${process.env.PATH}`,
      TASKDESK_ENV_FILE: path.join(t.dir, 'env'),
      TASKDESK_MESH_CONF: path.join(t.dir, 'mesh.conf'),
      TASKDESK_UPDATE_STATE: t.state,
      TASKDESK_DEPLOYED_FILE: path.join(t.dir, 'deployed'),
      TASKDESK_MESH_SCRIPT: path.join(t.dir, 'mesh.sh'),
      TASKDESK_SYSTEMD_DIR: path.join(t.dir, 'systemd'),
      TASKDESK_FIRST_LOGIN: path.join(t.dir, 'first-login.sh'),
      TASKDESK_DATA: t.dir,
      TASKDESK_NOW: String(NOW),
      TASKDESK_HS_ETC: path.join(t.dir, 'hs'),
      TASKDESK_HS_OWNER: `${os.userInfo().username}:${spawnSync('id', ['-gn'], { encoding: 'utf8' }).stdout.trim()}`,
      ...extra,
    },
  })
  const ran = fs.existsSync(path.join(t.dir, 'ran'))
  const policyFile = path.join(t.dir, 'hs', 'policy.hujson')
  const policy = fs.existsSync(policyFile) ? fs.readFileSync(policyFile, 'utf8') : null
  const hups = fs.existsSync(path.join(t.dir, 'hup')) ? fs.readFileSync(path.join(t.dir, 'hup'), 'utf8') : ''
  const file = path.join(t.state, 'mesh.json')
  const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  fs.rmSync(t.dir, { recursive: true, force: true })
  return { status: r.status, ran, out, stdout: r.stdout, policy, hups }
}

test('no network: runs mesh.sh once and notes the success', () => {
  const r = run(setup())
  assert.equal(r.status, 0)
  assert.equal(r.ran, true)
  assert.deepEqual(r.out, { ok: true, at: NOW, commit: 'c2' })
})

test('the network is there: nothing runs, nothing printed', () => {
  const r = run(setup({ env: 'TASKDESK_MESH_CONTROL=https://192-0-2-10.sslip.io\n' }), ['--now'])
  assert.equal(r.ran, false)
  assert.equal(r.out, null)
  assert.equal(r.stdout, '')
})

const POLICY = fs.readFileSync(path.join(path.dirname(SCRIPT), '..', '..', 'deploy', 'headscale-policy.hujson'), 'utf8')
const THERE = 'TASKDESK_MESH_CONTROL=https://192-0-2-10.sslip.io\n'

// Headscale's access rule as a server set up before cache-network-maps has it.
function withPolicy(t, text) {
  fs.mkdirSync(path.join(t.dir, 'hs'))
  fs.writeFileSync(path.join(t.dir, 'hs', 'policy.hujson'), text)
  fs.writeFileSync(path.join(t.dir, 'bin', 'systemctl'), `#!/usr/bin/env bash\necho "$*" >>"${t.dir}/hup"\n`, { mode: 0o755 })
  return t
}

test('the network is there: an older access rule is replaced and Headscale reads it again (SIGHUP, no restart)', () => {
  const old = '{"tagOwners":{"tag:taskdesk":[]},"acls":[{"action":"accept","src":["autogroup:member"],"dst":["tag:taskdesk:*"]}]}\n'
  const r = run(withPolicy(setup({ env: THERE }), old))
  assert.equal(r.status, 0)
  assert.equal(r.ran, false)
  assert.equal(r.policy, POLICY)
  assert.match(POLICY, /"cache-network-maps"/)
  assert.equal(r.hups, 'kill -s HUP --kill-whom=main taskdesk-headscale.service\n')
  assert.match(r.stdout, /access rule updated/)
  assert.equal(r.out, null)
})

test('the network is there and its rule is current: quiet, Headscale untouched', () => {
  const r = run(withPolicy(setup({ env: THERE }), POLICY))
  assert.equal(r.policy, POLICY)
  assert.equal(r.hups, '')
  assert.equal(r.stdout, '')
})

test('failed recently on this version: waits (also after a new version within the hour)', () => {
  const prev = { ok: false, at: NOW - 600, commit: 'c2', reason: 'failed' }
  assert.equal(run(setup({ prev })).ran, false)
  assert.equal(run(setup({ prev: { ...prev, commit: 'c1' } })).ran, false)
  assert.equal(run(setup({ prev: { ...prev, at: NOW - 23 * 3600 } })).ran, false)
})

test('failed before: a new version after an hour, or a day later, tries again', () => {
  assert.equal(run(setup({ prev: { ok: false, at: NOW - 3700, commit: 'c1', reason: 'failed' } })).ran, true)
  assert.equal(run(setup({ prev: { ok: false, at: NOW - 86400, commit: 'c2', reason: 'failed' } })).ran, true)
})

test('Update now tries at once', () => {
  const r = run(setup({ prev: { ok: false, at: NOW - 60, commit: 'c2', reason: 'failed' } }), ['--now'])
  assert.equal(r.ran, true)
  assert.equal(r.out.ok, true)
})

test('not on a machine image, without systemd, before the 1-Click first login, or when turned off', () => {
  assert.equal(run(setup(), [], { TASKDESK_IMAGE_BUILD: '1' }).ran, false)
  assert.equal(run(setup(), [], { TASKDESK_SYSTEMD_DIR: '/nonexistent' }).ran, false)
  const t = setup()
  fs.writeFileSync(path.join(t.dir, 'first-login.sh'), '')
  assert.equal(run(t).ran, false)
  const off = run(setup({ env: 'TASKDESK_MESH_AUTO=off\n', prev: { ok: false, at: 1, commit: 'c1', reason: 'failed' } }))
  assert.equal(off.ran, false)
  assert.equal(off.out, null, 'turned off: the notice goes too')
})

test('another program on 443/tcp: not taken over, the reason is noted', () => {
  const r = run(setup({ ss: 'LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("nginx",pid=812,fd=6))' }))
  assert.equal(r.ran, false)
  assert.equal(r.out.ok, false)
  assert.equal(r.out.reason, 'port443')
  assert.match(r.out.detail, /nginx/)
})

test('Headscale itself on 443 (a half-done setup) is no conflict', () => {
  assert.equal(run(setup({ ss: 'LISTEN 0 4096 *:443 *:* users:(("headscale",pid=9,fd=7))' })).ran, true)
})

test("Dreamshift's own old tailscale serve on 443 is turned off; one with another handler there is not", () => {
  const old = (handlers) => {
    const t = setup()
    const off = path.join(t.dir, 'off')
    const serve = JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { 'srv.example.ts.net:443': { Handlers: handlers } } })
    fs.writeFileSync(path.join(t.dir, 'bin', 'ss'), `#!/usr/bin/env bash\n[ -f '${off}' ] || echo 'LISTEN 0 4096 100.64.0.5:443 0.0.0.0:* users:(("tailscaled",pid=7,fd=9))'\n`, { mode: 0o755 })
    fs.writeFileSync(path.join(t.dir, 'bin', 'tailscale'), `#!/usr/bin/env bash\ncase "$*" in 'serve status --json') echo '${serve}' ;; 'serve --https=443 off') touch '${off}' ;; *) exit 1 ;; esac\n`, { mode: 0o755 })
    return run(t)
  }
  assert.equal(old({ '/': { Proxy: 'unix:/run/taskdesk/http.sock' } }).ran, true)
  const mixed = old({ '/': { Proxy: 'unix:/run/taskdesk/http.sock' }, '/grafana': { Proxy: 'http://127.0.0.1:3000' } })
  assert.equal(mixed.ran, false)
  assert.equal(mixed.out.reason, 'port443')
})

test('no public IPv4: not run, reason noip; a kept TASKDESK_MESH_HOST needs none', () => {
  const r = run(setup({ ip: '' }))
  assert.equal(r.ran, false)
  assert.equal(r.out.reason, 'noip')
  const t = setup({ ip: '' })
  fs.writeFileSync(path.join(t.dir, 'mesh.conf'), 'TASKDESK_MESH_HOST=mesh.example.com\n')
  assert.equal(run(t).ran, true)
})

test('mesh.sh fails: the update goes on (exit 0), its reason is kept', () => {
  const r = run(setup({ mesh: "Let's Encrypt gave no certificate: 443/tcp is blocked from outside (a cloud firewall)." }))
  assert.equal(r.status, 0)
  assert.equal(r.ran, true)
  assert.equal(r.out.ok, false)
  assert.equal(r.out.reason, 'firewall')
  assert.match(r.out.detail, /blocked from outside/)
  const other = run(setup({ mesh: 'Headscale did not start' }))
  assert.equal(other.out.reason, 'failed')
  assert.equal(other.out.detail, 'Headscale did not start')
})
