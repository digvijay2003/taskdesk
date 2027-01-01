// The command's name: Taskdesk is being renamed to Dreamshift, so the command line is `dreamshift` (kit/bin/dreamshift)
// and `taskdesk` (kit/bin/taskdesk) is the old name kept for people's own scripts, skills and rules ("Renames keep the
// old name working", CLAUDE.md; the model is ensureCompat in migrate.mjs):
// - until CLI_HINT_FROM the old name runs dreamshift without a word;
// - from CLI_HINT_FROM until CLI_COMPAT_UNTIL it says once on stderr that the name changes (never on stdout, which
//   scripts parse);
// - after CLI_COMPAT_UNTIL the kit's start removes its own ~/.local/bin/taskdesk link (only a link of ours, and only
//   when ~/.local/bin/dreamshift is there), as install-server.sh does with /usr/local/bin/taskdesk; kit/bin/taskdesk
//   itself and every TASKDESK_ name in the install scripts' link steps go in a release after that date.
// Wherever `taskdesk` is installed or linked, `dreamshift` is installed next to it (install.sh, install-server.sh,
// person-gateway.sh, export-to, setup, the desktop app's service); `ensureCommandNames` adds it at every start of the
// kit for installs from before, so they get it with their next update and nothing to do by hand.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** The old name keeps working until this day (inclusive). Removal: kit/bin/taskdesk and its links (see above). */
// COMPAT-UNTIL 2027-07-01: the old command name taskdesk for people's scripts, skills and rules
export const CLI_COMPAT_UNTIL = '2027-06-30'
/** From this day on the old name says on stderr that it changes. */
export const CLI_HINT_FROM = '2027-05-01'
export const NEW_COMMAND = 'dreamshift'
export const OLD_COMMAND = 'taskdesk'

/**
 * Today as YYYY-MM-DD in UTC. TASKDESK_COMPAT_TODAY (YYYYMMDD or YYYY-MM-DD, as install-server.sh reads it) sets
 * another day: for tests, and to see the hint early.
 */
export function today(env = process.env, now = new Date()) {
  const v = String(env.TASKDESK_COMPAT_TODAY ?? '').trim()
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(v)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : now.toISOString().slice(0, 10)
}

/** The one stderr line the old name prints on `day`, or '' (before CLI_HINT_FROM). Pure. */
export function shimHint(day = today()) {
  if (day < CLI_HINT_FROM) return ''
  if (day <= CLI_COMPAT_UNTIL) return `${OLD_COMMAND}: this command is called ${NEW_COMMAND} now; ${OLD_COMMAND} works until ${CLI_COMPAT_UNTIL}. Change your scripts to run ${NEW_COMMAND}.`
  return `${OLD_COMMAND}: this command is called ${NEW_COMMAND} now and ${OLD_COMMAND} is going away. Change your scripts to run ${NEW_COMMAND}.`
}

const lstat = p => fs.lstatSync(p, { throwIfNoEntry: false })

/** Where a link of ours named `taskdesk` leads, when `dreamshift` is right next to it (the same kit), else null. */
function newTwin(link) {
  try {
    if (!lstat(link)?.isSymbolicLink()) return null
    const target = path.resolve(path.dirname(link), fs.readlinkSync(link))
    if (path.basename(target) !== OLD_COMMAND) return null
    const twin = path.join(path.dirname(target), NEW_COMMAND)
    return fs.existsSync(twin) ? twin : null
  } catch {
    return null
  }
}

/**
 * At every start of the kit: ~/.local/bin/dreamshift next to our ~/.local/bin/taskdesk link (to the same kit), and after
 * CLI_COMPAT_UNTIL that old link removed. Never touches a file of the person's: only links whose target is named
 * taskdesk with a dreamshift beside it, and dreamshift only where nothing is. Returns what it did (one line each).
 * Cheap: two lstat calls when everything is in place.
 */
export function ensureCommandNames({ bin = path.join(os.homedir(), '.local', 'bin'), day = today(), env = process.env } = {}) {
  const done = []
  if (env.TASKDESK_KIT_HOME) return done
  const oldLink = path.join(bin, OLD_COMMAND)
  const newLink = path.join(bin, NEW_COMMAND)
  const twin = newTwin(oldLink)
  if (!twin) return done
  try {
    if (!lstat(newLink)) {
      fs.symlinkSync(twin, newLink)
      done.push(`${newLink} → ${twin} (the command is called ${NEW_COMMAND} now; ${OLD_COMMAND} works until ${CLI_COMPAT_UNTIL})`)
    }
    // A dangling link occupies the name but cannot replace the old command.
    if (day > CLI_COMPAT_UNTIL && fs.existsSync(newLink)) {
      fs.unlinkSync(oldLink)
      done.push(`${oldLink} removed (old name, kept until ${CLI_COMPAT_UNTIL}; the command is ${NEW_COMMAND})`)
    }
  } catch {}
  return done
}
