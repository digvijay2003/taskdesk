// A Mac without Apple's Command Line Tools (lib/cltshim.mjs): git through a wrapper that never opens Apple's install
// dialog, its folder right before /usr/bin. The wrapper itself runs here with a fake /usr/bin (it is plain sh).
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { SHIMMED, ensureCltShims, missingLine, pathWithShims, shimScript, useCltShims, cltPresent } from '../lib/cltshim.mjs'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'td-clt-'))

test('the folder goes right before /usr/bin, so a git earlier on the PATH (Homebrew) still wins', () => {
  const d = '/Users/x/.taskdesk/bin-shims'
  assert.equal(pathWithShims('/a/runtime/bin:/Users/x/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', d), `/a/runtime/bin:/Users/x/.local/bin:/opt/homebrew/bin:/usr/local/bin:${d}:/usr/bin:/bin`)
  // Once only, also when it is already there (the kit runs inside the service's PATH).
  assert.equal(pathWithShims(`/usr/local/bin:${d}:/usr/bin:/bin`, d), `/usr/local/bin:${d}:/usr/bin:/bin`)
  assert.equal(pathWithShims(`${d}:/opt/homebrew/bin:/usr/bin`, d), `/opt/homebrew/bin:${d}:/usr/bin`)
  // A trailing slash is still /usr/bin; no /usr/bin at all: at the end.
  assert.equal(pathWithShims('/usr/bin/:/bin', d), `${d}:/usr/bin/:/bin`)
  assert.equal(pathWithShims('/opt/homebrew/bin:/bin', d), `/opt/homebrew/bin:/bin:${d}`)
  assert.equal(pathWithShims('', d), d)
  assert.equal(pathWithShims(undefined, d), d)
})

test('the wrapper: the real git once the tools are there, else one line and exit 127', () => {
  assert.deepEqual(SHIMMED, ['git'])
  const s = shimScript('git')
  assert.match(s, /^#!\/bin\/sh\n/)
  assert.match(s, /if \/usr\/bin\/xcode-select -p >\/dev\/null 2>&1; then exec \/usr\/bin\/git "\$@"; fi/)
  assert.ok(s.includes(`echo "${missingLine('git')}" >&2`))
  assert.match(s, /\nexit 127\n$/)
  assert.equal(missingLine('git'), "git is not available yet: Apple's Command Line Tools are not installed (Dreamshift's setup can install them)")
  assert.throws(() => shimScript('git; rm -rf /'))
  assert.throws(() => shimScript('../git'))

  // Run it for real with /usr/bin swapped for a fake folder (same script text, only the two paths moved).
  const root = tmp()
  const fake = path.join(root, 'usr-bin')
  fs.mkdirSync(fake)
  fs.writeFileSync(path.join(fake, 'git'), '#!/bin/sh\necho "real git $*"\n', { mode: 0o755 })
  const sel = path.join(fake, 'xcode-select')
  const script = path.join(root, 'git')
  fs.writeFileSync(script, s.replaceAll('/usr/bin/', `${fake}/`), { mode: 0o755 })
  fs.writeFileSync(sel, '#!/bin/sh\nexit 2\n', { mode: 0o755 })
  let r = spawnSync(script, ['status', '--short'], { encoding: 'utf8' })
  assert.equal(r.status, 127)
  assert.equal(r.stdout, '')
  assert.equal(r.stderr.trim(), missingLine('git'))
  fs.writeFileSync(sel, '#!/bin/sh\necho /Library/Developer/CommandLineTools\n', { mode: 0o755 })
  r = spawnSync(script, ['status', '--short'], { encoding: 'utf8' })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim(), 'real git status --short')
})

test('service start: only on a Mac without the tools; wrappers written, PATH set; with the tools an old folder goes', () => {
  const root = tmp()
  const dir = path.join(root, 'bin-shims')
  const env = { PATH: '/usr/local/bin:/usr/bin:/bin' }
  assert.equal(ensureCltShims({ platform: 'linux', env, dir, present: () => false }), null)
  assert.equal(env.PATH, '/usr/local/bin:/usr/bin:/bin')
  assert.equal(fs.existsSync(dir), false)

  assert.equal(ensureCltShims({ platform: 'darwin', env, dir, present: () => false }), dir)
  assert.equal(env.PATH, `/usr/local/bin:${dir}:/usr/bin:/bin`)
  const file = path.join(dir, 'git')
  assert.equal(fs.readFileSync(file, 'utf8'), shimScript('git'))
  assert.equal(fs.statSync(file).mode & 0o777, 0o755)
  // Twice: the same PATH, the same file.
  ensureCltShims({ platform: 'darwin', env, dir, present: () => false })
  assert.equal(env.PATH, `/usr/local/bin:${dir}:/usr/bin:/bin`)

  // The kit's own start picks the folder up (no process started), only on a Mac and only while it is there.
  const kitEnv = { PATH: '/usr/bin:/bin' }
  assert.equal(useCltShims({ platform: 'linux', env: kitEnv, dir }), null)
  assert.equal(useCltShims({ platform: 'darwin', env: kitEnv, dir }), dir)
  assert.equal(kitEnv.PATH, `${dir}:/usr/bin:/bin`)

  // The tools installed: the next start removes the folder and leaves the PATH alone.
  const env2 = { PATH: '/usr/bin:/bin' }
  assert.equal(ensureCltShims({ platform: 'darwin', env: env2, dir, present: () => true }), null)
  assert.equal(env2.PATH, '/usr/bin:/bin')
  assert.equal(fs.existsSync(dir), false)
  assert.equal(useCltShims({ platform: 'darwin', env: env2, dir }), null)
})

test('cltPresent asks xcode-select -p and takes any failure as missing', () => {
  const calls = []
  assert.equal(cltPresent((cmd, args) => (calls.push([cmd, ...args]), { status: 0 })), true)
  assert.deepEqual(calls, [['/usr/bin/xcode-select', '-p']])
  assert.equal(cltPresent(() => ({ status: 2 })), false)
  assert.equal(cltPresent(() => ({ status: null, error: new Error('ENOENT') })), false)
  assert.equal(cltPresent(() => { throw new Error('boom') }), false)
})
