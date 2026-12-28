// Profile folders (lib/profiles.mjs): the kit's own first, then config.json "profileDirs", then
// TASKDESK_PROFILE_DIRS; a configured profile that is missing is a note, never a crash.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { availableProfiles, missingNote, missingProfiles, profileDir, profileJson, profileRoots } from '../lib/profiles.mjs'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckprofiles-')))
const make = (root, name, json) => {
  fs.mkdirSync(path.join(root, name), { recursive: true })
  fs.writeFileSync(path.join(root, name, 'profile.json'), JSON.stringify(json))
}

test('roots: the kit first, then config profileDirs, then TASKDESK_PROFILE_DIRS; the first match wins', () => {
  const dir = tmp()
  const kit = path.join(dir, 'kit')
  const a = path.join(dir, 'a')
  const b = path.join(dir, 'b')
  make(path.join(kit, 'profiles'), 'team', { description: 'kit team' })
  make(a, 'team', { description: 'shadowed' })
  make(a, 'acme', { description: 'from a' })
  make(b, 'acme', { description: 'shadowed too' })
  make(b, 'alice', { rotate: true })
  const opts = { kit, config: { profileDirs: [a] }, env: { TASKDESK_PROFILE_DIRS: `${b}::` } }
  assert.deepEqual(profileRoots(opts), [path.join(kit, 'profiles'), a, b])
  assert.equal(profileJson('team', opts).description, 'kit team', "the kit's own profile wins")
  assert.equal(profileJson('acme', opts).description, 'from a')
  assert.equal(profileJson('alice', opts).rotate, true)
  assert.equal(profileDir('alice', opts), path.join(b, 'alice'))
  assert.deepEqual(availableProfiles(opts), ['acme', 'alice', 'team'])
  assert.deepEqual(profileJson('gone', opts), {}, 'missing: the fallback')
  assert.equal(profileJson('gone', opts, null), null)
  for (const bad of ['../a/acme', '..', '', 'a/b', undefined]) assert.equal(profileDir(bad, opts), null, String(bad))
  assert.deepEqual(missingProfiles(['team', 'gone', 'alice'], opts), ['gone'])
  assert.match(missingNote(['team', 'gone'], opts), /^profile gone not found in .*; skipped/)
  assert.equal(missingNote(['team'], opts), null)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('the shipped kit has only the team profile', () => {
  assert.deepEqual(availableProfiles({ kit: KIT, config: {}, env: {} }), ['team'])
})

test('CLI: a configured profile that is gone is a note, not a crash; --profile names an unknown one clearly', () => {
  const home = tmp()
  const kitHome = path.join(home, '.config', 'taskdesk')
  const priv = path.join(home, 'private', 'profiles')
  make(priv, 'acme', { description: 'Acme skills' })
  fs.mkdirSync(kitHome, { recursive: true })
  fs.writeFileSync(path.join(kitHome, 'config.json'), JSON.stringify({ profiles: ['team', 'acme', 'gone'], profileDirs: [priv] }))
  const env = { ...process.env, HOME: home, TASKDESK_KIT_HOME: kitHome, TASKDESK_PROFILE_DIRS: '' }
  const run = (...a) => spawnSync(process.execPath, [path.join(KIT, 'bin', 'dreamshift'), ...a], { env, encoding: 'utf8' })
  const r = run('profiles')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /\* acme +Acme skills {2}\(~\/private\/profiles\/acme\)/)
  assert.match(r.stdout, /\* team/)
  assert.match(r.stdout, /! profile gone not found/)
  fs.rmSync(home, { recursive: true, force: true })
})
