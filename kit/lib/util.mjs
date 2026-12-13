// Small helpers shared by the taskdesk commands.
import { execFileSync, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spellLetters } from './letters.mjs'

export const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const HOME = os.homedir()
export const CONFIG_DIR = process.env.TASKDESK_KIT_HOME ?? path.join(HOME, '.config', 'taskdesk')
export const CACHE_DIR = path.join(HOME, '.cache', 'taskdesk')
export const BIN = path.join(KIT, 'bin', 'taskdesk')
/** Set while Taskdesk's update runs setup (scripts/install.sh): setup then leaves running agents alone. */
export const UPDATING = process.env.TASKDESK_KIT_UPDATE === '1'

/** A node path that survives upgrades: Homebrew's stable link if it points to this node, else this node. */
export const NODE = (() => {
  const real = fs.realpathSync(process.execPath)
  for (const p of ['/opt/homebrew/bin/node', '/usr/local/bin/node', path.join(HOME, '.local', 'bin', 'node')]) {
    try {
      if (fs.realpathSync(p) === real) return p
    } catch {}
  }
  return process.execPath
})()

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError) return fallback
    throw err
  }
}

/** Writes atomically (temp file + rename), mode 600 unless told otherwise. */
export function writeJson(file, data, { indent = 2, mode = 0o600 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, indent)}\n`, { mode })
    fs.renameSync(tmp, file)
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {}
    throw err
  }
}

export function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts })
}

/** Runs a command and returns { ok, out, err } instead of throwing. */
export function tryRun(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
  return { ok: r.status === 0, out: r.stdout ?? '', err: r.stderr ?? '' }
}

/** A program name a connector may require (`requires`): a plain name, nothing a shell reads as code. */
export const PROGRAM_NAME = /^[a-z0-9._-]+$/

/** Is this program on the PATH? The name goes to the shell as an argument, never as code. */
export function has(cmd) {
  if (typeof cmd !== 'string' || !PROGRAM_NAME.test(cmd)) return false
  return tryRun('/bin/sh', ['-c', 'command -v "$1"', 'sh', cmd]).ok
}

export const slug = s =>
  spellLetters(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

export function fail(msg, code = 1) {
  console.error(msg)
  process.exit(code)
}

/** Fills ${NAME} from the given lookup; ${HOME} and ${TASKDESK_KIT_HOME} (the kit's config folder) are paths, not keys. */
export function fill(value, lookup) {
  return value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, n) => (n === 'HOME' ? HOME : n === 'TASKDESK_KIT_HOME' ? CONFIG_DIR : lookup(n)))
}

export const placeholders = value => [...String(value).matchAll(/\$\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]).filter(n => n !== 'HOME' && n !== 'TASKDESK_KIT_HOME')
