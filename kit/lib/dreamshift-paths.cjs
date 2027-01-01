'use strict'
// Taskdesk is called Dreamshift now, and so are its folders: ~/.taskdesk → ~/.dreamshift, ~/.config/taskdesk →
// ~/.config/dreamshift (also ~/.cache, ~/.local/share and the hosting operator's ~/.config/taskdesk-hosting), and on a
// server /etc, /srv and /opt/taskdesk → …/dreamshift. Each folder moves once (an atomic rename; across file systems a
// verified copy), and its old name stays as a link to the new one (Windows: a junction), so people's scripts, running
// processes, launchd and systemd units, cron jobs, git worktrees and agent sessions that saved an absolute path keep
// working. docs/dreamshift-paths.md and .claude/rules/dreamshift-paths.md describe when it runs and what stays.
//
// Rules this file keeps:
// - It only moves while nothing of Dreamshift runs on those folders: the callers run it while the service is stopped
//   (scripts/restart-service.sh on a Mac, electron/localservice.cjs for the desktop app's own service and Linux,
//   electron/main.cjs on Windows, scripts/install-server.sh on a server).
// - Never over anything: when the new name is there already with other content, the old folder stays where it is and
//   the code keeps using it (`pick`). A failure leaves the old path in place; it is tried again next time.
// - The new name is only ever made by a move here. Code that is not sure falls back to the old name (`pick`), which
//   works in every state: a folder before the move, a link after it.
// - The links stay. LINKS_UNTIL is the earliest day a later change may take them away; nothing here removes them, since
//   other software (people's scripts, units, Claude Code's settings) points at the old names.
//
// One copy for the kit, the service and the scripts (kit/lib, also /opt/taskdesk/kit on a server) and one for the
// desktop app (electron/dreamshift-paths.cjs, the app ships only electron/): the two files are the same, byte for
// byte (kit/test/dreamshift-paths.test.mjs). No dependencies, CommonJS so both can load it.

const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { spawnSync } = require('node:child_process')

/** The old names stay links at least until this day. Nothing removes them by itself (see the header). */
// COMPAT-UNTIL 2027-07-01: old taskdesk paths kept as links for people's scripts and older installs (LINKS_UNTIL)
const LINKS_UNTIL = '2027-06-30'
const OLD = 'taskdesk'
const NEW = 'dreamshift'
/** Our own leftovers next to a folder: a copy being made, a copy's original kept, entries kept aside. */
const PARTIAL = '.dreamshift-partial'
const BEFORE = '.before-dreamshift'

/** A person's folders: old → new. Windows has the same names under %USERPROFILE% (only ~/.taskdesk is used there). */
function personPairs(home) {
  const p = (...a) => path.join(home, ...a)
  return [
    { what: 'data', old: p(`.${OLD}`), new: p(`.${NEW}`) },
    { what: 'config', old: p('.config', OLD), new: p('.config', NEW) },
    { what: 'cache', old: p('.cache', OLD), new: p('.cache', NEW) },
    { what: 'share', old: p('.local', 'share', OLD), new: p('.local', 'share', NEW) },
    { what: 'hosting', old: p('.config', `${OLD}-hosting`), new: p('.config', `${NEW}-hosting`) },
  ]
}

/** A server's folders: /etc, /srv and /opt. Not /opt/taskdesk-deploy, /var/lib/taskdesk-*, /run/taskdesk* (see the doc). */
function serverPairs(root = '/') {
  return ['etc', 'srv', 'opt'].map((d) => ({ what: d, old: path.join(root, d, OLD), new: path.join(root, d, NEW) }))
}

const lst = (p, fsx) => {
  try {
    return fsx.lstatSync(p)
  } catch {
    return null
  }
}
const realOf = (p, fsx) => {
  try {
    return fsx.realpathSync.native ? fsx.realpathSync.native(p) : fsx.realpathSync(p)
  } catch {
    return null
  }
}

/**
 * Where a folder is: the new name once the old one is our link to it (moved); the old name while it is a folder of its
 * own (not moved yet, or the new name was taken); the new name when only it is there; else the old name, so whatever
 * makes the folder first makes the one the next move takes along. Never the new name while the old is a real folder,
 * so code never flips to an empty new folder.
 */
function pick(oldPath, newPath, fsx = fs) {
  const o = lst(oldPath, fsx)
  if (o) {
    if (o.isSymbolicLink()) {
      const a = realOf(oldPath, fsx)
      if (a && a === realOf(newPath, fsx)) return newPath
    }
    return oldPath
  }
  try {
    if (fsx.statSync(newPath).isDirectory()) return newPath
  } catch {}
  return oldPath
}

/** ~/.dreamshift once moved, else ~/.taskdesk (the data folder's default, when TASKDESK_DATA is not set). */
const homeDataDir = (home = os.homedir(), fsx = fs) => pick(path.join(home, `.${OLD}`), path.join(home, `.${NEW}`), fsx)
/** ~/.config/dreamshift once moved, else ~/.config/taskdesk (the kit's folder). */
const configDir = (home = os.homedir(), fsx = fs) => pick(path.join(home, '.config', OLD), path.join(home, '.config', NEW), fsx)
/** ~/.cache/dreamshift once moved, else ~/.cache/taskdesk. */
const cacheDir = (home = os.homedir(), fsx = fs) => pick(path.join(home, '.cache', OLD), path.join(home, '.cache', NEW), fsx)
/** ~/.local/share/dreamshift once moved, else ~/.local/share/taskdesk. */
const shareDir = (home = os.homedir(), fsx = fs) => pick(path.join(home, '.local', 'share', OLD), path.join(home, '.local', 'share', NEW), fsx)

/** A folder that is its own mount point: never renamed (that would need the mount table changed). */
function isMount(p, fsx) {
  if (process.platform === 'win32') return false
  try {
    return fsx.statSync(p).dev !== fsx.statSync(path.dirname(p)).dev
  } catch {
    return false
  }
}

/**
 * What is there now:
 * none (neither), todo (the old folder, no new one), moved (the old name is our link to the new folder),
 * link-missing (only the new folder: an earlier run stopped between move and link), reverse (the new name is a link to
 * the old folder: it is taken away, then the move goes on), empty-new (an empty new folder next to the old one: taken
 * away, then the move goes on), conflict (both are there with content: nothing moves), mount (the old folder is a
 * mount point), foreign (the old name is a file, or a link of someone's own to elsewhere: left alone).
 */
function inspect(pair, fsx = fs) {
  const o = lst(pair.old, fsx)
  const n = lst(pair.new, fsx)
  if (!o && !n) return 'none'
  if (o && o.isSymbolicLink()) {
    const ro = realOf(pair.old, fsx)
    if (n && !n.isSymbolicLink() && n.isDirectory() && ro && ro === realOf(pair.new, fsx)) return 'moved'
    return 'foreign'
  }
  if (o && !o.isDirectory()) return 'foreign'
  if (!o) return n.isDirectory() && !n.isSymbolicLink() ? 'link-missing' : 'foreign'
  if (isMount(pair.old, fsx)) return 'mount'
  if (!n) return 'todo'
  if (n.isSymbolicLink()) return realOf(pair.new, fsx) && realOf(pair.new, fsx) === realOf(pair.old, fsx) ? 'reverse' : 'conflict'
  if (n.isDirectory()) {
    try {
      if (fsx.readdirSync(pair.new).length === 0) return 'empty-new'
    } catch {}
  }
  return 'conflict'
}

/** Something to do for this pair (a move or a missing link). */
const pending = (state) => ['todo', 'link-missing', 'reverse', 'empty-new'].includes(state)

const stamp = (now) => now.toISOString().replace(/[-:]/g, '').replace(/\..*/, '')

/** The old name as a link to the new folder: relative (it then also works inside a bind mount of its parent), a junction
 *  on Windows (no admin rights needed). Owned like its parent folder (root in /etc, the person in their home). */
function makeLink(pair, fsx, platform) {
  if (platform === 'win32') fsx.symlinkSync(pair.new, pair.old, 'junction')
  else fsx.symlinkSync(path.relative(path.dirname(pair.old), pair.new), pair.old)
  if (platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0) {
    try {
      const parent = fsx.statSync(path.dirname(pair.old))
      fsx.lchownSync(pair.old, parent.uid, parent.gid)
    } catch {}
  }
}

/**
 * Something made the old name again between the rename and the link (a process wrote into it in that instant): its
 * entries go into the new folder where that has none of the same name, the rest stays aside as <old>.left-<time>.
 * Returns that folder, or null.
 */
function takeBack(pair, fsx, now) {
  const st = lst(pair.old, fsx)
  if (!st || st.isSymbolicLink() || !st.isDirectory()) return null
  const left = []
  for (const name of fsx.readdirSync(pair.old)) {
    const to = path.join(pair.new, name)
    if (lst(to, fsx)) left.push(name)
    else fsx.renameSync(path.join(pair.old, name), to)
  }
  if (!left.length) {
    fsx.rmdirSync(pair.old)
    return null
  }
  const keep = `${pair.old}.left-${stamp(now)}`
  fsx.renameSync(pair.old, keep)
  return keep
}

/** Links the old name; on EEXIST (made again meanwhile) takes it back once and links again. */
function linkOld(pair, fsx, platform, now, notes) {
  try {
    makeLink(pair, fsx, platform)
    return
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
    if (inspect(pair, fsx) === 'moved') return
    const keep = takeBack(pair, fsx, now)
    if (keep) notes.push(`${pair.old} was made again during the move: what the new folder already had is in ${keep}`)
  }
  makeLink(pair, fsx, platform)
}

/** Every file, folder and link below a folder, as `rel type size mode [hash|target]` lines (owners too as root). */
function treeList(dir, fsx, withOwner) {
  const out = []
  const walk = (rel) => {
    const abs = rel ? path.join(dir, rel) : dir
    for (const name of fsx.readdirSync(abs).sort()) {
      const r = rel ? path.join(rel, name) : name
      const p = path.join(dir, r)
      const st = fsx.lstatSync(p)
      const own = withOwner ? ` ${st.uid}:${st.gid}` : ''
      const mode = (st.mode & 0o7777).toString(8)
      if (st.isSymbolicLink()) out.push(`${r} l ${fsx.readlinkSync(p)}${own}`)
      else if (st.isDirectory()) {
        out.push(`${r} d ${mode}${own}`)
        walk(r)
      } else if (st.isFile()) out.push(`${r} f ${st.size} ${mode} ${crypto.createHash('sha256').update(fsx.readFileSync(p)).digest('hex')}${own}`)
      else out.push(`${r} o ${mode}${own}`)
    }
  }
  walk('')
  return out
}

/** The first difference of two trees, or null when they are the same. */
function treeDiff(a, b, fsx = fs, withOwner = false) {
  let la
  let lb
  try {
    la = treeList(a, fsx, withOwner)
    lb = treeList(b, fsx, withOwner)
  } catch (err) {
    return `cannot read: ${err.message}`
  }
  for (let i = 0; i < Math.max(la.length, lb.length); i++) if (la[i] !== lb[i]) return `${la[i] ?? '(missing)'} vs ${lb[i] ?? '(missing)'}`
  return null
}

/** cp that keeps owners, modes, times, links and (GNU) ACLs and extended attributes. */
function copyTree(from, to, platform) {
  const args = platform === 'linux' ? ['-a', '--', from, to] : ['-pPR', from, to]
  const r = spawnSync('cp', args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`cp failed: ${(r.stderr || r.error?.message || '').trim()}`)
}

/**
 * The old folder is on another file system than its new name (EXDEV: a mount below, overlayfs): copy it to
 * <new>.dreamshift-partial, compare every file, then put the copy in place, keep the original as
 * <old>.before-dreamshift (deleted only by a person, never here) and link the old name. Any failure takes our copy
 * away again and leaves the old folder as it was.
 */
function copyMove(pair, o) {
  const { fsx, platform, now, notes, copy = copyTree } = o
  if (platform === 'win32') throw Object.assign(new Error('on another drive: not moved'), { code: 'EXDEV' })
  const tmp = `${pair.new}${PARTIAL}`
  fsx.rmSync(tmp, { recursive: true, force: true })
  const root = typeof process.getuid === 'function' && process.getuid() === 0
  try {
    copy(pair.old, tmp, platform)
    const diff = treeDiff(pair.old, tmp, fsx, root)
    if (diff) throw new Error(`the copy differs (${diff})`)
    fsx.renameSync(tmp, pair.new)
  } catch (err) {
    fsx.rmSync(tmp, { recursive: true, force: true })
    throw err
  }
  let keep = `${pair.old}${BEFORE}`
  if (lst(keep, fsx)) keep = `${keep}-${stamp(now)}`
  fsx.renameSync(pair.old, keep)
  try {
    linkOld(pair, fsx, platform, now, notes)
  } catch (err) {
    fsx.renameSync(keep, pair.old)
    fsx.rmSync(pair.new, { recursive: true, force: true })
    throw err
  }
  notes.push(`${pair.old} was on another file system: copied and checked; the original stays in ${keep} until you delete it`)
}

/** Moves one pair. Returns { what, old, new, state, result, error?, notes } with result moved | linked | kept | failed. */
function moveOne(pair, opts = {}) {
  const fsx = opts.fs || fs
  const platform = opts.platform || process.platform
  const now = opts.now || new Date()
  const notes = []
  const state = inspect(pair, fsx)
  const out = (result, extra = {}) => ({ what: pair.what, old: pair.old, new: pair.new, state, result, notes, ...extra })
  // A copy an earlier run left halfway is ours: away with it (the original is untouched by then).
  try {
    if (lst(`${pair.new}${PARTIAL}`, fsx)) fsx.rmSync(`${pair.new}${PARTIAL}`, { recursive: true, force: true })
  } catch {}
  if (!pending(state)) return out('kept')
  if (opts.dryRun) return out('would move')
  try {
    if (state === 'link-missing') {
      linkOld(pair, fsx, platform, now, notes)
      return out('linked')
    }
    if (state === 'reverse') fsx.unlinkSync(pair.new)
    if (state === 'empty-new') fsx.rmdirSync(pair.new)
    fsx.mkdirSync(path.dirname(pair.new), { recursive: true })
    try {
      fsx.renameSync(pair.old, pair.new)
    } catch (err) {
      if (err.code !== 'EXDEV') throw err
      copyMove(pair, { fsx, platform, now, notes, copy: opts.copy })
      return out('moved')
    }
    try {
      linkOld(pair, fsx, platform, now, notes)
    } catch (err) {
      // The old name must work: put the folder back where it was.
      if (!lst(pair.old, fsx)) fsx.renameSync(pair.new, pair.old)
      throw err
    }
    return out('moved')
  } catch (err) {
    return out('failed', { error: err.message })
  }
}

/** Claude Code's name for a session folder (~/.claude/projects/<name>): the physical path, every other sign a dash. */
const projectName = (p) => p.replace(/[^a-zA-Z0-9]/g, '-')

/** The start folders (`cwd`) a session folder's transcripts name, from the start of up to three of them. */
function sessionCwds(dir, fsx) {
  const found = new Set()
  let files = []
  try {
    files = fsx.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).slice(0, 3)
  } catch {}
  for (const f of files) {
    let fd
    try {
      fd = fsx.openSync(path.join(dir, f), 'r')
      const buf = Buffer.alloc(65536)
      const text = buf.subarray(0, fsx.readSync(fd, buf, 0, buf.length, 0)).toString('utf8')
      for (const m of text.matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g)) {
        try {
          found.add(JSON.parse(m[1]))
        } catch {}
      }
    } catch {
    } finally {
      if (fd !== undefined) fsx.closeSync(fd)
    }
  }
  return [...found]
}

/** A session folder written to in the last few minutes: a session that runs now may still append to it there. */
const LIVE_MS = 5 * 60 * 1000
function liveDir(dir, fsx, now) {
  try {
    return fsx.readdirSync(dir).some((f) => {
      const st = lst(path.join(dir, f), fsx)
      return st && now.getTime() - st.mtimeMs < LIVE_MS
    })
  } catch {
    return false
  }
}

/**
 * Claude Code keeps a session under the physical path of its start folder, so a session that started in a moved folder
 * (~/.taskdesk/app, /srv/taskdesk/…) is looked for under the new name after the move: its folder in
 * <home>/.claude/projects is renamed to match, so `--resume` finds it. Only folders whose transcripts say they started
 * there; one that Claude Code shortened (very long paths) stays as it is. One a session wrote to in the last minutes
 * waits for a later start (that session may still be running and would write on under the old name). When the new
 * name is there already, the entries it lacks go into it and the rest stays.
 * `moves`: [{ from, to }] physical paths before and after.
 */
function moveClaudeProjects(home, moves, opts = {}) {
  const fsx = opts.fs || fs
  const now = opts.now || new Date()
  const dir = path.join(home, '.claude', 'projects')
  const done = []
  let names = []
  try {
    names = fsx.readdirSync(dir)
  } catch {
    return done
  }
  for (const name of names) {
    for (const { from, to } of moves) {
      const enc = projectName(from)
      if (name !== enc && !name.startsWith(`${enc}-`)) continue
      const cwd = sessionCwds(path.join(dir, name), fsx).find((c) => (c === from || c.startsWith(`${from}/`) || c.startsWith(`${from}\\`)) && projectName(c) === name)
      if (!cwd) continue
      const src = path.join(dir, name)
      const target = projectName(to + cwd.slice(from.length))
      if (liveDir(src, fsx, now)) {
        done.push(`${src} kept for now: a session wrote to it in the last minutes (moved at a later start)`)
        break
      }
      try {
        if (!lst(path.join(dir, target), fsx)) {
          fsx.renameSync(src, path.join(dir, target))
          done.push(`${src} → ${target}`)
          break
        }
        const left = []
        for (const f of fsx.readdirSync(src)) {
          if (lst(path.join(dir, target, f), fsx)) left.push(f)
          else fsx.renameSync(path.join(src, f), path.join(dir, target, f))
        }
        if (!left.length) fsx.rmdirSync(src)
        done.push(left.length ? `${src} → ${target} (${left.length} of the same name kept in ${name})` : `${src} → ${target} (merged)`)
      } catch (err) {
        done.push(`${src} kept: ${err.message}`)
      }
      break
    }
  }
  return done
}

/**
 * Moves the pairs (in order) and then the Claude Code session folders of `homes` that started in one of them.
 * TASKDESK_MOVE_PATHS=0 turns it off (everything then stays at the old names, which keep working).
 */
function moveAll(pairs, opts = {}) {
  const fsx = opts.fs || fs
  const env = opts.env || process.env
  if (env.TASKDESK_MOVE_PATHS === '0') return { results: pairs.map((p) => ({ what: p.what, old: p.old, new: p.new, state: inspect(p, fsx), result: 'kept', notes: ['TASKDESK_MOVE_PATHS=0'] })), sessions: [] }
  const results = []
  const moves = []
  for (const pair of pairs) {
    const state = inspect(pair, fsx)
    // Physical paths, as Claude Code names its session folders. A pair moved at an earlier start counts too: a session
    // that was still writing then is moved now.
    const parent = realOf(path.dirname(pair.old), fsx)
    const from = pending(state) || state === 'moved' ? (parent ? path.join(parent, path.basename(pair.old)) : null) : null
    const r = moveOne(pair, opts)
    results.push(r)
    if (from && (r.result === 'moved' || r.result === 'linked' || (state === 'moved' && r.result === 'kept'))) {
      const to = realOf(pair.new, fsx)
      if (to) moves.push({ from, to })
    }
  }
  // Folders someone else moves (a server's /srv, /etc and /opt, moved by root): only their sessions follow here.
  for (const pair of opts.follow || []) {
    const parent = realOf(path.dirname(pair.old), fsx)
    if (parent && inspect(pair, fsx) === 'moved') moves.push({ from: path.join(parent, path.basename(pair.old)), to: realOf(pair.new, fsx) })
  }
  const sessions = moves.length && !opts.dryRun ? (opts.homes || []).flatMap((h) => moveClaudeProjects(h, moves, opts)) : []
  return { results, sessions }
}

/** Takes a move back by hand (`undo`): the link goes, the folder gets its old name again. Only for a moved pair. */
function undoOne(pair, opts = {}) {
  const fsx = opts.fs || fs
  const state = inspect(pair, fsx)
  try {
    if (state === 'moved') {
      fsx.unlinkSync(pair.old)
      try {
        fsx.renameSync(pair.new, pair.old)
      } catch (err) {
        makeLink(pair, fsx, opts.platform || process.platform)
        throw err
      }
      return { what: pair.what, old: pair.old, new: pair.new, state, result: 'back' }
    }
    if (state === 'link-missing') {
      fsx.renameSync(pair.new, pair.old)
      return { what: pair.what, old: pair.old, new: pair.new, state, result: 'back' }
    }
    return { what: pair.what, old: pair.old, new: pair.new, state, result: 'kept' }
  } catch (err) {
    return { what: pair.what, old: pair.old, new: pair.new, state, result: 'failed', error: err.message }
  }
}

/** One line per pair for a log. */
function describe(r, home = os.homedir()) {
  const t = (p) => (home && p.startsWith(`${home}${path.sep}`) ? `~${p.slice(home.length)}` : p)
  const base = `${t(r.old)} → ${t(r.new)}`
  const line = {
    moved: `${base}: moved; the old name stays a link to it`,
    linked: `${base}: the old name is a link to it again`,
    back: `${base}: moved back (undo)`,
    'would move': `${base}: would move (${r.state})`,
    failed: `${base}: not moved (${r.error}); the old folder stays in use, tried again next time`,
  }[r.result] ?? (r.state === 'conflict' ? `${base}: both are there with content: nothing moved, the old folder stays in use` : r.state === 'mount' ? `${base}: the old folder is a mount point: not moved` : r.state === 'foreign' ? `${base}: ${t(r.old)} is not a folder of Taskdesk's (a file, or a link of its own): left alone` : null)
  return [line, ...(r.notes || [])].filter(Boolean)
}

/** A person's moves (Mac, Linux desktop, Windows): their folders, then their Claude Code sessions. */
const movePerson = (home = os.homedir(), opts = {}) => moveAll(personPairs(home), { homes: [home], ...opts })

/**
 * A server's own moves (as root, its units stopped): /etc, /srv and /opt. Never a person's home: root renaming in a
 * folder its owner controls could be led elsewhere by a link of theirs. Each person's folders and sessions move as that
 * person (`person --home H --server-moves`, scripts/install-server.sh).
 */
function moveServer({ root = '/', ...opts } = {}) {
  return moveAll(serverPairs(root), { ...opts, homes: [] })
}

function cli(argv) {
  const [cmd = 'status', ...rest] = argv
  const opt = (name) => {
    const i = rest.indexOf(`--${name}`)
    return i >= 0 ? rest[i + 1] : undefined
  }
  const home = opt('home') || os.homedir()
  const homes = (opt('homes') || '').split(',').filter(Boolean)
  const server = cmd === 'server' || rest.includes('--server')
  const pairs = server ? [...serverPairs(opt('root') || '/'), ...homes.flatMap((h) => personPairs(h))] : personPairs(home)
  // --server-moves (a person's run on a server, as that person): the sessions that started in the server's moved
  // folders follow too; root never renames anything in a person's home.
  const follow = !server && rest.includes('--server-moves') ? serverPairs(opt('root') || '/') : []
  const print = (rs) => {
    for (const r of rs) for (const l of describe(r, server ? null : home)) console.log(l)
  }
  if (cmd === 'status' || cmd === 'pending') {
    const states = pairs.map((p) => ({ ...p, state: inspect(p) }))
    if (cmd === 'pending') return states.some((s) => pending(s.state)) && process.env.TASKDESK_MOVE_PATHS !== '0' ? 0 : 1
    for (const s of states) console.log(`${s.state.padEnd(12)} ${s.old} → ${s.new}`)
    return 0
  }
  if (cmd === 'person' || cmd === 'server') {
    const dryRun = rest.includes('--dry-run')
    const { results, sessions } = cmd === 'server' ? moveServer({ root: opt('root') || '/', dryRun }) : moveAll(pairs, { homes: [home], follow, dryRun })
    print(results.filter((r) => r.result !== 'kept' || ['conflict', 'mount', 'foreign'].includes(r.state)))
    for (const l of sessions) console.log(`Claude Code sessions: ${l}`)
    return results.some((r) => r.result === 'failed') ? 1 : 0
  }
  if (cmd === 'undo') {
    // As root (--server) only the server's own folders; a person undoes their own as themselves.
    const rs = [...(server ? serverPairs(opt('root') || '/') : pairs)].reverse().map((p) => undoOne(p))
    print(rs.filter((r) => r.result !== 'kept'))
    return rs.some((r) => r.result === 'failed') ? 1 : 0
  }
  console.error(`usage: dreamshift-paths.cjs status|pending|person|server|undo [--home DIR] [--server] [--homes A,B] [--root DIR] [--server-moves] [--dry-run]`)
  return 2
}

module.exports = {
  LINKS_UNTIL,
  personPairs,
  serverPairs,
  pick,
  homeDataDir,
  configDir,
  cacheDir,
  shareDir,
  inspect,
  pending,
  moveOne,
  moveAll,
  movePerson,
  moveServer,
  moveClaudeProjects,
  projectName,
  treeDiff,
  undoOne,
  describe,
  cli,
}

if (require.main === module) process.exitCode = cli(process.argv.slice(2))
