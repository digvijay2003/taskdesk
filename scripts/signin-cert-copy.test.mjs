// The certificate copy for the server's own sign-in address (scripts/server/signin-cert-copy.sh, run as headscale by
// deploy/taskdesk-signin-cert.service): one regular file, 0640, moved into place; a symbolic link is refused.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server', 'signin-cert-copy.sh')
const run = (src, dest) => spawnSync('sh', [SCRIPT, src, dest], { encoding: 'utf8' })

test('copies the certificate file: same bytes, 0640, no temp file left', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-certcopy-'))
  try {
    const src = path.join(dir, 'signin.example.com')
    fs.writeFileSync(src, 'key and certificate chain\n', { mode: 0o600 })
    fs.mkdirSync(path.join(dir, 'out'))
    const dest = path.join(dir, 'out', 'cert.pem')
    fs.writeFileSync(dest, 'old')
    const r = run(src, dest)
    assert.equal(r.status, 0, r.stderr)
    assert.equal(fs.readFileSync(dest, 'utf8'), fs.readFileSync(src, 'utf8'))
    assert.equal(fs.statSync(dest).mode & 0o777, 0o640)
    assert.deepEqual(fs.readdirSync(path.join(dir, 'out')), ['cert.pem'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('a symbolic link as the source is refused and the copy stays as it was', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-certcopy-'))
  try {
    const secret = path.join(dir, 'secret')
    fs.writeFileSync(secret, 'not for the service')
    const src = path.join(dir, 'signin.example.com')
    fs.symlinkSync(secret, src)
    fs.mkdirSync(path.join(dir, 'out'))
    const dest = path.join(dir, 'out', 'cert.pem')
    fs.writeFileSync(dest, 'old')
    const r = run(src, dest)
    assert.notEqual(r.status, 0)
    assert.match(r.stderr, /a link is refused/)
    assert.equal(fs.readFileSync(dest, 'utf8'), 'old')
    assert.deepEqual(fs.readdirSync(path.join(dir, 'out')), ['cert.pem'])
    // A missing source too.
    assert.notEqual(run(path.join(dir, 'none'), dest).status, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
