// `taskdesk run`: a pinned `npx -y pkg@version` connector starts its installed bin without npm (lib/connectors.mjs).
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { installHint, npxBin } from '../lib/connectors.mjs'

function cache(entries) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'npx-'))
  for (const [hash, spec, name, version, bin] of entries) {
    const dir = path.join(root, hash)
    fs.mkdirSync(path.join(dir, 'node_modules', name), { recursive: true })
    fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ _npx: { packages: [spec] } }))
    fs.writeFileSync(path.join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ name, version, bin }))
    for (const b of typeof bin === 'string' ? [name.split('/').pop()] : Object.keys(bin)) fs.writeFileSync(path.join(dir, 'node_modules', '.bin', b), '')
  }
  fs.writeFileSync(path.join(root, 'stray-file'), '')
  return root
}

test('pinned package: its bin with the remaining args', () => {
  const root = cache([['a1', 'slack-mcp-server@1.3.0', 'slack-mcp-server', '1.3.0', { 'slack-mcp-server': 'bin/index.js' }]])
  assert.deepEqual(npxBin(['-y', 'slack-mcp-server@1.3.0', '--transport', 'stdio'], root), { command: path.join(root, 'a1', 'node_modules', '.bin', 'slack-mcp-server'), args: ['--transport', 'stdio'] })
})

test('scoped package with a differently named single bin', () => {
  const root = cache([['b2', '@hubspot/mcp-server@0.4.0', '@hubspot/mcp-server', '0.4.0', { 'mcp-hubspot': 'dist/index.js' }]])
  assert.equal(npxBin(['-y', '@hubspot/mcp-server@0.4.0'], root)?.command, path.join(root, 'b2', 'node_modules', '.bin', 'mcp-hubspot'))
})

test('several bins: the one named like the package', () => {
  const root = cache([['c3', 'tool@2.0.0', 'tool', '2.0.0', { helper: 'h.js', tool: 't.js' }]])
  assert.equal(npxBin(['tool@2.0.0'], root)?.command, path.join(root, 'c3', 'node_modules', '.bin', 'tool'))
})

test('falls back to npx: no version, other version, not installed, --package', () => {
  const root = cache([['d4', 'x@1.0.0', 'x', '1.0.1', 'i.js'], ['e5', 'y@latest', 'y', '1.0.0', 'i.js']])
  assert.equal(npxBin(['-y', 'x@1.0.0'], root), null)
  assert.equal(npxBin(['-y', 'y@latest'], root), null)
  assert.equal(npxBin(['-y', 'y'], root), null)
  assert.equal(npxBin(['-y', 'z@1.0.0'], root), null)
  assert.equal(npxBin(['-y', 'x@1.0.0', '--package', 'q'], root), null)
  assert.equal(npxBin(['-y', 'x@1.0.0'], path.join(root, 'missing')), null)
})

test('npm 10 cache: the package in dependencies with a caret, no _npx field', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'npx-'))
  const dir = path.join(root, 'f6')
  fs.mkdirSync(path.join(dir, 'node_modules', 'chrome-devtools-mcp'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ dependencies: { 'chrome-devtools-mcp': '^1.13.0' } }))
  fs.writeFileSync(path.join(dir, 'node_modules', 'chrome-devtools-mcp', 'package.json'), JSON.stringify({ name: 'chrome-devtools-mcp', version: '1.13.0', bin: { 'chrome-devtools-mcp': 'build/index.js' } }))
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', 'chrome-devtools-mcp'), '')
  assert.deepEqual(npxBin(['-y', 'chrome-devtools-mcp@1.13.0', '--x'], root), { command: path.join(dir, 'node_modules', '.bin', 'chrome-devtools-mcp'), args: ['--x'] })
  assert.equal(npxBin(['-y', 'chrome-devtools-mcp@1.12.0'], root), null, 'another pinned version is not this install')
})

test('taskdesk run hands over to the exec helper only where it can', async () => {
  const { execHelper } = await import('../lib/connectors.mjs')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exec-'))
  const bin = path.join(dir, 'taskdesk-exec')
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 })
  const plain = path.join(dir, 'plain')
  fs.writeFileSync(plain, '', { mode: 0o644 })
  const on = { platform: 'linux', can: true }
  assert.equal(execHelper({}, { ...on, paths: [bin] }), bin)
  assert.equal(execHelper({}, { ...on, paths: [path.join(dir, 'missing'), bin] }), bin, 'the first one installed')
  assert.equal(execHelper({}, { ...on, paths: [plain] }), null, 'not executable')
  assert.equal(execHelper({}, { ...on, paths: ['taskdesk-exec'] }), null, 'only an absolute path')
  assert.equal(execHelper({}, { ...on, paths: [dir] }), null, 'a folder')
  assert.equal(execHelper({}, { platform: 'darwin', can: true, paths: [bin] }), null, 'Linux only')
  assert.equal(execHelper({}, { platform: 'linux', can: false, paths: [bin] }), null, 'Node without process.execve')
  assert.equal(execHelper({ TASKDESK_RUN_EXEC: '0' }, { ...on, paths: [bin] }), null)
})

test('installHint names the program a connector waits for, not Node for everything (#5760)', () => {
  assert.equal(installHint('npx', 'linux'), 'Node.js 20+')
  assert.equal(installHint('npx', 'darwin'), 'brew install node')
  assert.equal(installHint('uvx', 'linux'), 'uv: astral.sh/uv')
  assert.equal(installHint('uvx', 'darwin'), 'brew install uv')
  assert.equal(installHint('cua-driver', 'linux'), 'turn on computer use: Settings › Your computer')
  assert.equal(installHint('docker', 'darwin'), 'not found: install docker')
})
