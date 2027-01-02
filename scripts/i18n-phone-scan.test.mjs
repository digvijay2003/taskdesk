import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { keysUsed, root, scanApp } from './i18n-phone-scan.mjs'

test('keysUsed: an escaped backslash before n stays a backslash and an n', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-i18n-scan-')), 'a.swift')
  fs.writeFileSync(file, 'tr("a\\\\nb") + tr("c\\nd \\"e\\"")')
  assert.deepEqual(keysUsed('ios', [path.relative('.', file)]).map((k) => k.key), ['a\\nb', 'c\nd "e"'])
})

test('keysUsed: plural() hands both of its keys to tr()', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'td-i18n-scan-')), 'a.kt')
  fs.writeFileSync(file, 'Text(plural("1 login", "{n} logins", count("login"), "vault" to v))')
  assert.deepEqual(keysUsed('android', [path.relative('.', file)]).map((k) => k.key), ['1 login', '{n} logins'])
})

test('scanApp, keysUsed, and relative CLI invocation accept absolute file paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-i18n-abs-'))
  try {
    const file = path.join(dir, 'a.swift')
    fs.writeFileSync(file, 'Text("Hello world")\nText(tr("Save changes"))\n')
    assert.deepEqual(scanApp('ios', [file]).map((h) => h.text), ['Hello world'])
    assert.deepEqual(keysUsed('ios', [file]).map((k) => k.key), ['Save changes'])
    const r = spawnSync(process.execPath, ['scripts/i18n-phone-scan.mjs', 'ios', file], { cwd: root, encoding: 'utf8' })
    assert.equal(r.status, 1)
    assert.match(r.stdout, /Hello world/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
