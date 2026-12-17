// update-mac.sh --auto holds an update that restarts the service while a chat works, whatever its engine: Claude Code,
// Codex, Antigravity and the ACP agents run as the service's children under names of their own, and Taskdesk's own
// agent loop runs inside the service. update-mac.sh runs for real with stubs for uname, launchctl, pgrep and the copy's
// install.sh, so nothing is installed.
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

/** A computer whose service (pid 42) runs from the copy, with these chats in tasks.json and these processes as the
 *  service's children; then a new commit with server code, so the next update restarts the service. */
function computer({ chats, children = [] }) {
  const src = origin()
  const home = tmp()
  const app = path.join(home, '.taskdesk/app')
  assert.equal(updateMac(src, home).code, 0)
  const plist = path.join(home, 'Library/LaunchAgents/dev.taskdesk.service.plist')
  fs.mkdirSync(path.dirname(plist), { recursive: true })
  fs.writeFileSync(plist, `<string>${app}/server/index.ts</string>\n`)
  // update-mac.sh puts ~/.local/bin first on the PATH.
  const local = path.join(home, '.local/bin')
  fs.mkdirSync(local, { recursive: true })
  fs.writeFileSync(path.join(local, 'launchctl'), '#!/bin/sh\n[ "$1" = list ] && printf "42\\t0\\tdev.taskdesk.service\\n"\nexit 0\n', { mode: 0o755 })
  // pgrep over a process table (~/procs: "<parent pid> <command line>"), -P and -f as pgrep has them.
  fs.writeFileSync(path.join(local, 'pgrep'), [
    '#!/bin/bash',
    'ppid=""; pat=""',
    'while [ $# -gt 0 ]; do case "$1" in -P) ppid="$2"; shift 2 ;; -a|-f|-l) shift ;; *) pat="$1"; shift ;; esac; done',
    'found=1',
    'while read -r pp cmd; do',
    '  [ -z "$ppid" ] || [ "$pp" = "$ppid" ] || continue',
    '  if printf "%s\\n" "$cmd" | grep -Eq -- "$pat"; then echo "$cmd"; found=0; fi',
    'done < "$HOME/procs"',
    'exit $found',
    '',
  ].join('\n'), { mode: 0o755 })
  fs.writeFileSync(path.join(home, 'procs'), [...children.map((c) => `42 ${c}`), '1 /usr/sbin/cfprefsd agent', ''].join('\n'))
  fs.writeFileSync(path.join(home, '.taskdesk/tasks.json'), JSON.stringify(chats))
  fs.writeFileSync(path.join(src, 'server/index.ts'), 'export const v = 2;\n')
  git(src, 'add', '-A')
  git(src, 'commit', '-q', '-m', 'two')
  return { src, home }
}

const CODEX = '/Users/alex/.taskdesk/app/node_modules/.pnpm/@openai+codex@0.80.0-darwin-arm64/node_modules/@openai/codex/vendor/aarch64-apple-darwin/bin/codex app-server --listen stdio://'

/** The update waited: nothing new installed, the wait is noted. */
function waited(r) {
  assert.equal(r.code, 0, r.out)
  assert.match(r.out, /waits: it restarts the service/, `the update did not wait for the working chat:\n${r.out}`)
  assert.equal(r.installed.length, 1, `installed (the service restarted) while a chat works: ${r.installed.join(', ')}`)
}

test('a Codex chat that works holds the automatic update, as a Claude Code chat does', () => {
  const { src, home } = computer({ chats: [{ id: 'a', status: 'working' }], children: [CODEX] })
  waited(updateMac(src, home, ['--auto']))
})

test("a chat of Taskdesk's own agent loop holds it too: it runs inside the service, no process of its own", () => {
  const { src, home } = computer({ chats: [{ id: 'a', status: 'working' }, { id: 'b', status: 'input' }] })
  waited(updateMac(src, home, ['--auto']))
})

test('an agent that answers a question about a card holds it: the chat stays under Needs you, its turn runs (busy)', () => {
  const { src, home } = computer({ chats: [{ id: 'a', status: 'input', busy: true }], children: [CODEX] })
  waited(updateMac(src, home, ['--auto']))
})

test('no chat works: the update installs at once', () => {
  const { src, home } = computer({ chats: [{ id: 'a', status: 'input', busy: false }, { id: 'b', status: 'archived' }, { id: 'c', status: 'working' }] })
  // The chat that runs the update itself does not hold it (as update-server.sh).
  const r = updateMac(src, home, ['--auto'], { TASKDESK_TASK: 'c' })
  assert.equal(r.code, 0, r.out)
  assert.doesNotMatch(r.out, /waits:/)
  assert.equal(r.installed.length, 2, r.out)
})
