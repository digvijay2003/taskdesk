'use strict'
// Writing a file whole: the one way the kit, the service, the scripts and the desktop app replace a file. A reader (or a
// program that stops halfway and starts again) sees the old or the new content, never an empty or a cut-off file, as a
// plain writeFileSync leaves it between opening the file and the end of its data.
//
// - The data goes into a temp file of its own beside the target (parallel writers never share one; the same folder, so
//   the rename never crosses a file system), is flushed to disk, then renamed over the target, and the folder is
//   flushed too where the system allows it (not on Windows; there a rename that a scanner blocks for a moment is tried
//   again). A failure removes the temp file and leaves the target as it was.
// - A link (a settings file or MEMORY.md kept in a dotfiles repo) stays a link: the new content goes to the file it
//   points at, also when that file is not there yet.
// - Rights: `mode` gives the file exactly that mode (0o600 for keys and tokens). Without it a file that is there keeps
//   its mode, and its owner when root writes it (on a file system without modes that part is skipped); a new one gets
//   the usual mode (0o666 less the umask).
// - The whole content is in memory. A download or another stream writes its own part file and renames it when done.
//
// One copy for the kit, the service and the scripts (kit/lib) and one for the desktop app (electron/writeatomic.cjs,
// the app ships only electron/): the two files are the same, byte for byte (kit/test/writeatomic.test.mjs). No
// dependencies, CommonJS so both can load it.

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

/** At most this many links are followed (the system's own limit is about as many). */
const MAX_LINKS = 40

/** The file a write lands in: links followed to the end, also to a file not there yet. */
function targetOf(file) {
  for (let i = 0; i < MAX_LINKS; i++) {
    let st
    try {
      st = fs.lstatSync(file)
    } catch {
      return file
    }
    if (!st.isSymbolicLink()) return file
    file = path.resolve(path.dirname(file), fs.readlinkSync(file))
  }
  return file
}

async function targetOfAsync(file) {
  for (let i = 0; i < MAX_LINKS; i++) {
    let st
    try {
      st = await fs.promises.lstat(file)
    } catch {
      return file
    }
    if (!st.isSymbolicLink()) return file
    file = path.resolve(path.dirname(file), await fs.promises.readlink(file))
  }
  return file
}

/** At most this many bytes of the file's name go into the temp name, so a name near the system's 255 still fits. */
const NAME_BYTES = 100

function shortName(name) {
  const chars = [...name]
  while (Buffer.byteLength(chars.join('')) > NAME_BYTES) chars.pop()
  return chars.join('')
}

/** A temp name beside `file` that no other write uses at the same time (another call, another process). */
function tmpOf(file) {
  const name = `.${shortName(path.basename(file))}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  return path.join(path.dirname(file), name)
}

/** The names tmpOf makes: `.<name>.<pid>.<12 hex>.tmp`. */
const TMP_NAME = /^\..+\.([1-9]\d{0,9})\.[0-9a-f]{12}\.tmp$/

/** The pid of the writer when `name` is one of our temp names, else null. */
function tmpPid(name) {
  const m = TMP_NAME.exec(name)
  return m ? Number(m[1]) : null
}

/** Mode and owner the new file gets: the mode asked for, else the file's own mode and owner, else nothing to change. */
function rightsOf(st, mode) {
  const root = process.getuid?.() === 0
  return {
    mode: mode ?? (st ? st.mode & 0o7777 : undefined),
    asked: mode !== undefined,
    owner: root && st && (st.uid !== 0 || st.gid !== 0) ? [st.uid, st.gid] : null,
  }
}

/**
 * A file system without POSIX modes or owners (SMB, exFAT, some FUSE) refuses to set them. A mode or owner that is only
 * kept does not stop the write there; a mode asked for does.
 */
const NO_MODES = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EINVAL'])
const keepOnly = (err, asked) => {
  if (asked || !NO_MODES.has(err.code)) throw err
}

/** Windows: a virus scanner or the indexer holding the file for a moment makes the rename fail; it is tried again. */
const RENAME_TRIES = 3
const RENAME_WAIT_MS = 50
const BUSY = new Set(['EPERM', 'EBUSY'])

function renameOver(from, to, { platform = process.platform, rename = fs.renameSync } = {}) {
  for (let i = 1; ; i++) {
    try {
      return rename(from, to)
    } catch (err) {
      if (platform !== 'win32' || !BUSY.has(err.code) || i >= RENAME_TRIES) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_WAIT_MS)
    }
  }
}

async function renameOverAsync(from, to, { platform = process.platform, rename = fs.promises.rename } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await rename(from, to)
    } catch (err) {
      if (platform !== 'win32' || !BUSY.has(err.code) || i >= RENAME_TRIES) throw err
      await new Promise(resolve => setTimeout(resolve, RENAME_WAIT_MS))
    }
  }
}

function syncDir(dir) {
  let fd
  try {
    fd = fs.openSync(dir, 'r')
    fs.fsyncSync(fd)
  } catch {
    // Windows cannot open a folder; the rename is done either way.
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

async function syncDirAsync(dir) {
  let fh
  try {
    fh = await fs.promises.open(dir, 'r')
    await fh.sync()
  } catch {
    // As in syncDir.
  } finally {
    await fh?.close()
  }
}

/**
 * Writes `data` (text or bytes) to `file` whole. Throws when it could not; the file is then as it was and no temp file
 * stays. Options: `mode` (exact mode of the file), `dirMode` (mode of folders it makes), `mtimeMs` (a time of its own,
 * e.g. an imported note keeps the time it had where it came from).
 */
function writeFileAtomic(file, data, { mode, dirMode, mtimeMs } = {}) {
  file = targetOf(file)
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: dirMode })
  let st = null
  try {
    st = fs.statSync(file)
  } catch {}
  const rights = rightsOf(st, mode)
  const tmp = tmpOf(file)
  try {
    // A new file without a mode asked for gets 0o666 less the umask; else the exact mode, set once it is ours alone.
    const fd = fs.openSync(tmp, 'wx', rights.mode === undefined ? 0o666 : 0o600)
    try {
      fs.writeFileSync(fd, data)
      if (rights.owner) {
        try {
          fs.fchownSync(fd, ...rights.owner)
        } catch (err) {
          keepOnly(err, false)
        }
      }
      if (rights.mode !== undefined && (fs.fstatSync(fd).mode & 0o7777) !== rights.mode) {
        try {
          fs.fchmodSync(fd, rights.mode)
        } catch (err) {
          keepOnly(err, rights.asked)
        }
      }
      if (mtimeMs) fs.futimesSync(fd, new Date(mtimeMs), new Date(mtimeMs))
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    renameOver(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
  syncDir(path.dirname(file))
}

/** writeFileAtomic without blocking: the same rules. */
async function writeFileAtomicAsync(file, data, { mode, dirMode, mtimeMs } = {}) {
  file = await targetOfAsync(file)
  await fs.promises.mkdir(path.dirname(file), { recursive: true, mode: dirMode })
  const st = await fs.promises.stat(file).catch(() => null)
  const rights = rightsOf(st, mode)
  const tmp = tmpOf(file)
  try {
    const fh = await fs.promises.open(tmp, 'wx', rights.mode === undefined ? 0o666 : 0o600)
    try {
      await fh.writeFile(data)
      if (rights.owner) await fh.chown(...rights.owner).catch(err => keepOnly(err, false))
      if (rights.mode !== undefined && ((await fh.stat()).mode & 0o7777) !== rights.mode) {
        await fh.chmod(rights.mode).catch(err => keepOnly(err, rights.asked))
      }
      if (mtimeMs) await fh.utimes(new Date(mtimeMs), new Date(mtimeMs))
      await fh.sync()
    } finally {
      await fh.close()
    }
    await renameOverAsync(tmp, file)
  } catch (err) {
    await fs.promises.rm(tmp, { force: true })
    throw err
  }
  await syncDirAsync(path.dirname(file))
}

// Temp files a crash left: a process killed between the write and the rename leaves its temp file beside the target.
// sweepTmp removes them, at the service's start over its data folder and the memory store (server/index.ts).
// - Only one of our temp names (tmpPid), a plain file (a link is never followed, neither to a file nor into a folder),
//   owned by this user (a file of another user is not ours to judge).
// - Only when it is older than SWEEP_AGE_MS AND its writer no longer runs. A write takes milliseconds, so an hour old
//   temp file belongs to no write in progress, also of a writer this pid check cannot see (another machine on a shared
//   folder, another container); the pid check keeps the one of a writer that runs but was stopped (SIGSTOP, a
//   suspended laptop). A pid used again by another process only keeps a leftover until a later start; age alone would
//   be safe as well, the pid alone not (a writer elsewhere). The age is the change time: a write that gives the file a
//   time of its own (mtimeMs) sets its modification time into the past before the rename.
// - Bounded: folders breadth first, at most SWEEP_DEPTH levels below `dir` and SWEEP_ENTRIES entries in all;
//   node_modules and .git are skipped (a checkout in the data folder holds no state).
const SWEEP_AGE_MS = 60 * 60_000
const SWEEP_DEPTH = 4
const SWEEP_ENTRIES = 20_000
const SWEEP_SKIP = new Set(['node_modules', '.git'])

/** Whether a process with this pid runs (EPERM: it does, as another user). */
function pidAlive(pid) {
  if (pid === process.pid) return true
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

/** Removes the temp files writes left in `dir` (rules above). Returns the paths it removed; never throws. */
function sweepTmp(dir, { now = Date.now(), ageMs = SWEEP_AGE_MS, depth = SWEEP_DEPTH, entries = SWEEP_ENTRIES, alive = pidAlive } = {}) {
  const uid = process.getuid?.()
  const removed = []
  let seen = 0
  let level = [dir]
  for (let d = 0; d <= depth && level.length; d++) {
    const next = []
    for (const folder of level) {
      let list
      try {
        list = fs.readdirSync(folder, { withFileTypes: true })
      } catch {
        continue
      }
      for (const e of list) {
        if (++seen > entries) return removed
        const p = path.join(folder, e.name)
        if (e.isDirectory()) {
          if (!SWEEP_SKIP.has(e.name)) next.push(p)
          continue
        }
        const pid = e.isFile() ? tmpPid(e.name) : null
        if (pid === null) continue
        try {
          const st = fs.lstatSync(p)
          if (!st.isFile() || (uid !== undefined && st.uid !== uid)) continue
          if (now - st.ctimeMs < ageMs || alive(pid)) continue
          fs.unlinkSync(p)
          removed.push(p)
        } catch {
          // Gone meanwhile, or not ours to remove: left as it is.
        }
      }
    }
    level = next
  }
  return removed
}

module.exports = { writeFileAtomic, writeFileAtomicAsync, renameOver, renameOverAsync, tmpPid, sweepTmp }
