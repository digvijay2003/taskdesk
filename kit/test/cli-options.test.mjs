import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'dreamshift')

test('memory --dir <dir> list --json treats --dir value as option argument, not subcommand', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cli-opts-'))
  try {
    const home = path.join(root, 'home')
    const memDir = path.join(root, 'mem')
    fs.mkdirSync(home, { recursive: true })
    fs.mkdirSync(memDir, { recursive: true })
    const env = {
      ...process.env,
      HOME: home,
      TASKDESK_KIT_HOME: path.join(home, '.config', 'taskdesk'),
      TASKDESK_KIT_SECRETS: 'file',
    }
    const r = spawnSync(process.execPath, [BIN, 'memory', '--dir', memDir, 'list', '--json'], {
      env,
      encoding: 'utf8',
      input: '',
    })
    assert.equal(r.status, 0, r.stderr)
    const parsed = JSON.parse(r.stdout)
    assert.equal(parsed.dir, memDir)
    assert.deepEqual(parsed.notes, [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('every value-taking opt(--flag) in bin/taskdesk is excluded from positional()', () => {
  const src = fs.readFileSync(BIN, 'utf8')
  const opts = [...new Set([...src.matchAll(/opt\('--([a-z0-9-]+)'\)/g)].map(m => m[1]))]
  const rxMatch = src.match(/const positional = .*\^--\(([^)]+)\)\$/)
  assert.ok(rxMatch, 'positional() exclusion regex not found')
  const excluded = new Set(rxMatch[1].split('|'))
  const missing = opts.filter(o => !excluded.has(o))
  assert.deepEqual(missing, [], `opt() flags missing from positional(): ${missing.join(', ')}`)
})

test('an option takes its value after = too (--dir=<dir>), as after a space', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cli-opts-eq-'))
  try {
    const home = path.join(root, 'home')
    const memDir = path.join(root, 'mem')
    fs.mkdirSync(home, { recursive: true })
    fs.mkdirSync(memDir, { recursive: true })
    const env = { ...process.env, HOME: home, USERPROFILE: home, TASKDESK_KIT_HOME: path.join(home, '.config', 'taskdesk'), TASKDESK_KIT_SECRETS: 'file' }
    const r = spawnSync(process.execPath, [BIN, 'memory', `--dir=${memDir}`, 'list', '--json'], { env, encoding: 'utf8', input: '' })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(JSON.parse(r.stdout).dir, memDir)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('memory unadopt --json gives Claude Code its folder back (a shared server runs it so when the mode leaves Dreamshift memory)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cli-unadopt-'))
  try {
    const settings = path.join(home, '.claude', 'settings.json')
    fs.mkdirSync(path.dirname(settings), { recursive: true })
    fs.writeFileSync(settings, JSON.stringify({ autoMemoryDirectory: '~/.taskdesk/memory' }))
    const env = { ...process.env, HOME: home, USERPROFILE: home, TASKDESK_KIT_HOME: path.join(home, '.config', 'taskdesk'), TASKDESK_KIT_SECRETS: 'file' }
    delete env.TASKDESK_MEMORY_DIR
    const r = spawnSync(process.execPath, [BIN, 'memory', 'unadopt', '--json'], { env, encoding: 'utf8', input: '' })
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout), { changed: true, to: null })
    assert.equal(JSON.parse(fs.readFileSync(settings, 'utf8')).autoMemoryDirectory, undefined)
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
