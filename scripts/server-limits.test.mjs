// limits.sh adds only daemon.json options that the log driver and a Swarm node accept. A dry run prints what it would add.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const LIMITS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'limits.sh')

/** What limits.sh would add to this daemon.json on a machine with this Swarm state. */
function added(daemon, swarm = 'inactive') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-limits-'))
  try {
    const file = path.join(dir, 'daemon.json')
    fs.writeFileSync(file, `${JSON.stringify(daemon, null, 2)}\n`)
    fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh\n[ "$1" = info ] && echo ${swarm}\n`, { mode: 0o755 })
    const r = spawnSync('bash', [LIMITS, '--dry-run'], {
      env: { PATH: `${dir}:${process.env.PATH}`, DOCKER_DAEMON_JSON: file, SKIP_SYSTEMD: '1' },
      encoding: 'utf8',
    })
    assert.equal(r.status, 0, r.stderr)
    const diff = r.stdout.split(`would change ${file}:`)[1]
    assert.ok(diff, r.stdout)
    return [...diff.matchAll(/^\s*\+\s*"([a-z-]+)"/gm)].map((m) => m[1])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('Docker defaults leave out what journald and a Swarm node refuse', { skip: process.platform !== 'linux' }, () => {
  const plain = added({ debug: true })
  for (const key of ['max-size', 'max-file', 'live-restore', 'cgroup-parent']) assert.ok(plain.includes(key), key)

  const journald = added({ 'log-driver': 'journald' })
  assert.ok(!journald.includes('max-size') && !journald.includes('max-file'), journald.join())
  assert.ok(journald.includes('live-restore'))

  const swarm = added({ debug: true }, 'active')
  assert.ok(!swarm.includes('live-restore'), swarm.join())
  assert.ok(swarm.includes('max-size'))
})
