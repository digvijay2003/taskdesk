// Apple's Command Line Tools on a Mac that has none. There /usr/bin/git (like /usr/bin/python3, make, clang) is only a
// stub: every call opens Apple's dialog "The 'git' command requires the command line developer tools. Would you like to
// install the tools now?". The service runs git at startup in many places (the person's git name, the version check,
// folders, places, …) and so does the kit, so on a fresh Mac that dialog popped up behind the welcome tour.
//
// One place fixes it for everything Dreamshift starts: at the start of the service (server/cltshim.ts), when the tools
// are missing, a folder of tiny wrappers (<data>/bin-shims) goes into the PATH right before /usr/bin. A git of the
// person's own earlier on the PATH (Homebrew, ~/.local/bin) still wins. The wrapper runs /usr/bin/git as soon as the
// tools are there (it asks `xcode-select -p` on every call), so it gets out of the way by itself once the person
// installs them; until then it says why in one line and exits 127, like a missing command. Agent sessions, terminals
// and kit processes get the same PATH (env.ts cleanEnv builds on process.env.PATH); the kit's command adds the folder
// too when it runs on its own (useCltShims). Installing the tools is the person's own choice: the welcome tour's
// install step offers it (server/installer.ts).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import dreamshiftPaths from './dreamshift-paths.cjs'

/** The /usr/bin stubs Dreamshift or the kit calls on its own (at start or in the background). Only git today: none of
 *  Apple's other stubs (python3, make, clang, xcrun) runs at start; agents that call those do so in a task. */
export const SHIMMED = ['git']

/** Where the wrappers go: <data>/bin-shims (TASKDESK_DATA, else ~/.dreamshift or ~/.taskdesk). */
export const shimDir = (dataDir = process.env.TASKDESK_DATA || dreamshiftPaths.homeDataDir(os.homedir())) => path.join(dataDir, 'bin-shims')

/** The one line the wrapper prints while the tools are missing. */
export const missingLine = name => `${name} is not available yet: Apple's Command Line Tools are not installed (Dreamshift's setup can install them)`

/** The wrapper for one stub. Pure. */
export function shimScript(name) {
  if (!/^[a-z0-9][a-z0-9._+-]*$/i.test(name)) throw new Error(`not a command name: ${name}`)
  return `#!/bin/sh
# Dreamshift (kit/lib/cltshim.mjs): /usr/bin/${name} opens Apple's install dialog while the Command Line Tools are missing.
# Once they are installed this runs the real ${name}.
if /usr/bin/xcode-select -p >/dev/null 2>&1; then exec /usr/bin/${name} "$@"; fi
echo "${missingLine(name)}" >&2
exit 127
`
}

/** PATH with `dir` right before the first /usr/bin (at the end when there is none), and nowhere else. Pure. */
export function pathWithShims(PATH, dir) {
  const parts = String(PATH ?? '').split(':').filter(p => p && p !== dir)
  const at = parts.findIndex(p => p.replace(/\/+$/, '') === '/usr/bin')
  if (at < 0) parts.push(dir)
  else parts.splice(at, 0, dir)
  return parts.join(':')
}

/** Are Apple's developer tools there? `xcode-select -p` answers it without any dialog (it is a real program, not one
 *  of the stubs). */
export function cltPresent(run = spawnSync) {
  try {
    return run('/usr/bin/xcode-select', ['-p'], { stdio: 'ignore', timeout: 5000 }).status === 0
  } catch {
    return false
  }
}

/** Writes the wrappers into `dir` (only when missing or different). */
export function writeShims(dir, names = SHIMMED) {
  fs.mkdirSync(dir, { recursive: true })
  for (const name of names) {
    const file = path.join(dir, name)
    const want = shimScript(name)
    let have = null
    try {
      have = fs.readFileSync(file, 'utf8')
    } catch {}
    if (have !== want) {
      fs.writeFileSync(`${file}.tmp`, want, { mode: 0o755 })
      fs.renameSync(`${file}.tmp`, file)
    }
    fs.chmodSync(file, 0o755)
  }
}

/**
 * The service's start (server/cltshim.ts): on a Mac without the tools, writes the wrappers and puts their folder into
 * `env.PATH` (process.env by default), so the service and everything it starts gets them. With the tools there, an
 * old folder of wrappers goes. Returns the folder, or null (not a Mac, or the tools are there). Never throws: a
 * failure only leaves the PATH as it was.
 */
export function ensureCltShims({ platform = process.platform, env = process.env, dir = shimDir(env.TASKDESK_DATA || undefined), present = () => cltPresent() } = {}) {
  if (platform !== 'darwin') return null
  try {
    if (present()) {
      fs.rmSync(dir, { recursive: true, force: true })
      return null
    }
    writeShims(dir)
    env.PATH = pathWithShims(env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin', dir)
    return dir
  } catch {
    return null
  }
}

/**
 * The kit's start (kit/bin/taskdesk, also from a launchd job or a terminal): the service's wrappers, when it made them,
 * onto this PATH too. No process started here (the kit runs often, the status line too): the folder is there only
 * while the service found the tools missing, and each wrapper checks again on every call.
 */
export function useCltShims({ platform = process.platform, env = process.env, dir = shimDir(env.TASKDESK_DATA || undefined), exists = fs.existsSync } = {}) {
  if (platform !== 'darwin' || !exists(path.join(dir, 'git'))) return null
  env.PATH = pathWithShims(env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin', dir)
  return dir
}
