// scripts/ios-archive-check.sh: a built iPhone app keeps the ids an installed app is known by (TestFlight checks every build).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('./ios-archive-check.sh', import.meta.url))
const BUNDLE = 'dev.example.app'

const xml = body => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${body}</dict></plist>`
const str = (k, v) => `<key>${k}</key><string>${v}</string>`
const arr = (k, vs) => `<key>${k}</key><array>${vs.map(v => `<string>${v}</string>`).join('')}</array>`

// An archive like xcodebuild's, with the app and its three extensions; `o` changes one part.
function archive(o = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ios-archive-'))
  const app = path.join(dir, 'Products/Applications/Dreamshift.app')
  mkdirSync(path.join(app, 'PlugIns'), { recursive: true })
  const id = o.id ?? BUNDLE
  writeFileSync(path.join(app, 'Info.plist'), xml([
    str('CFBundleIdentifier', id),
    str('CFBundleDisplayName', o.name ?? 'Dreamshift'),
    `<key>CFBundleURLTypes</key><array><dict>${str('CFBundleURLName', 'dev.taskdesk.pair')}${arr('CFBundleURLSchemes', o.schemes ?? ['taskdesk', 'dreamshift'])}</dict></array>`,
    str('TDPushKeychainGroup', `${id}.push`),
    str('TDPasswordsKeychainGroup', `${id}.passwords`),
    str('TDShareGroup', `group.${id}`),
    arr('BGTaskSchedulerPermittedIdentifiers', ['dev.taskdesk.refresh']),
  ].join('')))
  for (const [folder, suffix] of [['DreamshiftNotify', 'notify'], ['DreamshiftAutoFill', 'autofill'], ['DreamshiftShare', 'share']]) {
    if (o.without === suffix) continue
    const ext = path.join(app, 'PlugIns', `${folder}.appex`)
    mkdirSync(ext)
    writeFileSync(path.join(ext, 'Info.plist'), xml(str('CFBundleIdentifier', `${id}.${suffix}`)))
  }
  return dir
}

function check(dir) {
  // PATH without codesign (Linux has none; on a Mac the fake archive is unsigned anyway).
  const r = spawnSync('bash', [SCRIPT, dir, BUNDLE], { encoding: 'utf8' })
  rmSync(dir, { recursive: true, force: true })
  return { code: r.status, out: r.stdout + r.stderr }
}

test('the same ids pass, whatever the folders are called', () => {
  const r = check(archive())
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /All ids as before/)
  assert.match(r.out, /extension: dev\.example\.app\.notify \(DreamshiftNotify\.appex\)/)
})

test('a changed bundle id, scheme or name fails', () => {
  for (const [o, msg] of [
    [{ id: 'dev.example.other' }, /bundle id is 'dev\.example\.other'/],
    [{ schemes: ['dreamshift'] }, /URL schemes/],
    [{ name: 'Taskdesk' }, /display name is 'Taskdesk'/],
    [{ without: 'autofill' }, /No extension with the bundle id dev\.example\.app\.autofill/],
  ]) {
    const r = check(archive(o))
    assert.equal(r.code, 1, r.out)
    assert.match(r.out, msg)
  }
})
