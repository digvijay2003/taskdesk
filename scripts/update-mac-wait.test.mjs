// update-mac.sh --auto holds an update that restarts the service while a chat works (tasks.json), whatever its engine:
// Codex, Antigravity and the ACP agents run under names of their own, Dreamshift's own agent loop inside the service.
// update-mac.sh runs for real with stubs for uname, launchctl and the copy's install.sh, so nothing is installed.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url))
const dirs = []
process.on('exit', () => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
})
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'td-updatewait-'))
  dirs.push(d)
  return d
}
const GIT_ENV = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { env: { ...process.env, ...GIT_ENV }, encoding: 'utf8' }).trim()

/** An origin with a stub install.sh that logs the commit it installs. */
function origin() {
  const dir = tmp()
  git(dir, 'init', '-q', '-b', 'master')
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'server'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'scripts/install.sh'), '#!/bin/bash\necho "installed $(git -C "$(dirname "$0")/.." rev-parse --short HEAD)" >> "$HOME/installed.log"\n', { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'scripts/service-files.mjs'), fs.readFileSync(path.join(SCRIPTS, 'service-files.mjs'), 'utf8'))
  fs.writeFileSync(path.join(dir, 'server/index.ts'), 'export const v = 1;\n')
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'one')
  return dir
}

function updateMac(src, home, args = [], env = {}) {
  const bin = path.join(home, 'bin')
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\necho Darwin\n', { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'launchctl'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const r = spawnSync('bash', [path.join(SCRIPTS, 'update-mac.sh'), ...args], {
    env: { ...process.env, ...GIT_ENV, HOME: home, PATH: `${bin}:${process.env.PATH}`, UPDATE_FROM: src, TASKDESK_APP_DIR: path.join(home, '.taskdesk/app'), TASKDESK_UPDATE_CHANNEL: 'edge', TASKDESK_TASK: '', ...env },
    encoding: 'utf8',
  })
  const log = path.join(home, 'installed.log')
  return { code: r.status, out: r.stdout + r.stderr, installed: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [] }
}

test('a working chat of any engine holds the automatic update; the chat that runs it does not', () => {
  const src = origin()
  const home = tmp()
  const app = path.join(home, '.taskdesk/app')
  assert.equal(updateMac(src, home).code, 0)
  // The service (pid 42) runs from the copy; update-mac.sh puts ~/.local/bin first on the PATH.
  const plist = path.join(home, 'Library/LaunchAgents/dev.taskdesk.service.plist')
  fs.mkdirSync(path.dirname(plist), { recursive: true })
  fs.writeFileSync(plist, `<string>${app}/server/index.ts</string>\n`)
  const local = path.join(home, '.local/bin')
  fs.mkdirSync(local, { recursive: true })
  fs.writeFileSync(path.join(local, 'launchctl'), '#!/bin/sh\n[ "$1" = list ] && printf "42\\t0\\tdev.taskdesk.service\\n"\nexit 0\n', { mode: 0o755 })
  fs.writeFileSync(path.join(src, 'server/index.ts'), 'export const v = 2;\n')
  git(src, 'add', '-A')
  git(src, 'commit', '-q', '-m', 'two')
  const tasks = path.join(home, '.taskdesk/tasks.json')

  // A chat whose turn runs (busy) with no process of its own (Dreamshift's agent loop, an agent answering a card question).
  fs.writeFileSync(tasks, JSON.stringify([{ id: 'a', status: 'input', busy: true }, { id: 'b', status: 'archived' }]))
  let r = updateMac(src, home, ['--auto'])
  assert.match(r.out, /waits: it restarts the service and an agent works in 1 chat/, r.out)
  assert.equal(r.installed.length, 1, r.out)

  // Only the chat that runs the update works: it installs at once (as update-server.sh).
  fs.writeFileSync(tasks, JSON.stringify([{ id: 'a', status: 'input', busy: false }, { id: 'c', status: 'working' }]))
  r = updateMac(src, home, ['--auto'], { TASKDESK_TASK: 'c' })
  assert.doesNotMatch(r.out, /waits:/, r.out)
  assert.equal(r.installed.length, 2, r.out)
})
