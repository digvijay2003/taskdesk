// Reading a file a person or a repository controls, from the service itself (and from the kit's code it runs, such as
// the PreToolUse hooks of pretool.mjs). On a shared server the service runs as its own user and can read its secrets
// (/srv/taskdesk/secrets) and every person's group-readable files, while each person controls their home: a name the
// service checked can be a symlink or a FIFO by the time it opens it. So such a file is opened once, never through a
// link at its end (O_NOFOLLOW) and never blocking (O_NONBLOCK: a FIFO would hang the service's event loop), and every
// check runs on what was opened: a regular file, its real place from /proc (a folder on the way may have been swapped
// for a link since any realpath), its owner, its size. The caller reads from the open fd. A read with a limit stops at
// the limit, also where fstat says 0 (procfs, some FUSE file systems). server/safefile.ts gives the same functions to
// the service; tested in server/safefile.test.ts. Plain Node, no dependencies.
import fs from 'node:fs'
import path from 'node:path'

/** The most of a repository's file the service reads: its instructions (cut there, see readTextHead) and its small
 *  settings and .mcp.json (a bigger one is left out, see readJsonFile). A link to a log or a disk image is no such file. */
export const REPO_FILE_MAX = 1024 * 1024

/** The most of the person's own settings file the service reads (~/.claude/settings.json, <data>/settings.json): far
 *  above any real one, since it is the person's and not a repository's; it only keeps a file without end out. */
export const OWN_FILE_MAX = 64 * 1024 * 1024

/** Whether `file` is `root` or below it. */
export const isInside = (root, file) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

/** Opens `file` for reading the safe way (above), or null when it is missing, not a regular file, a link at its end,
 *  outside `roots`, someone else's or too large. Close the fd (`fs.closeSync`) when done. */
export function openSafe(file, opts = {}) {
  let real
  try {
    real = fs.realpathSync(file)
  } catch {
    return null
  }
  let fd
  try {
    fd = fs.openSync(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK)
  } catch {
    return null
  }
  let keep = false
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile()) return null
    if (opts.maxBytes !== undefined && st.size > opts.maxBytes) return null
    if (opts.uid !== undefined && st.uid !== opts.uid) return null
    // What was opened, not what the name points to now; only needed to check the roots (a process without /proc, such
    // as a hook in a sandbox, still reads a file anywhere).
    const opened = opts.roots && process.platform === 'linux' ? fs.readlinkSync(`/proc/self/fd/${fd}`) : real
    if (opts.roots && !opts.roots.some((r) => isInside(r, opened))) return null
    keep = true
    return { fd, real: opened, size: st.size, uid: st.uid }
  } catch {
    return null
  } finally {
    if (!keep) fs.closeSync(fd)
  }
}

/** Opens `file` with `flags` (fs.constants) for a tool that works on any path the agent names (the own loop's Read,
 *  Write and Edit): links are followed (a Write through a dangling link makes its target), but the open never waits
 *  (O_NONBLOCK: a named pipe waits for its other end, and the service with it) and the type is checked on what was
 *  opened, so nothing can swap the path between a check and the open. A file or a folder passes (reading a folder then
 *  fails with Node's own EISDIR); anything else throws "<file> is not a regular file.", and a missing or unreadable
 *  file keeps Node's error. Gives the fd and the opened file's size; close the fd when done. */
export function openNoWait(file, flags) {
  const special = () => new Error(`${file} is not a regular file.`)
  let fd
  try {
    fd = fs.openSync(file, flags | fs.constants.O_NONBLOCK)
  } catch (e) {
    // A pipe nobody reads, a socket (ENXIO) or a device it may not open is still no regular file.
    let st
    try {
      st = fs.statSync(file, { throwIfNoEntry: false })
    } catch {
      /* keep the open's error */
    }
    throw st && !st.isFile() && !st.isDirectory() ? special() : e
  }
  try {
    const st = fs.fstatSync(fd)
    if (!st.isFile() && !st.isDirectory()) throw special()
    return { fd, size: st.size }
  } catch (e) {
    fs.closeSync(fd)
    throw e
  }
}

/** At most `max` bytes from an open fd, from where it stands, and whether more follow. Reads until the end of the file
 *  rather than trusting `size` (fstat's, a hint): procfs and some FUSE files say 0 and still have text. */
export function readUpTo(fd, max, size = 0) {
  let buf = Buffer.alloc(Math.min(max, size > 0 ? size : 64 * 1024))
  let got = 0
  for (;;) {
    if (got === buf.length) {
      if (got >= max) break
      const next = Buffer.alloc(Math.min(max, Math.max(buf.length * 2, 64 * 1024)))
      buf.copy(next, 0, 0, got)
      buf = next
    }
    const n = fs.readSync(fd, buf, got, buf.length - got, null)
    if (!n) return { bytes: buf.subarray(0, got), more: false }
    got += n
  }
  return { bytes: buf, more: fs.readSync(fd, Buffer.alloc(1), 0, 1, null) > 0 }
}

/** The bytes of `file`, opened with `openSafe` (with `maxBytes`, never more than that, see readUpTo); null when it may
 *  not be read. */
export function readSafe(file, opts = {}) {
  const o = openSafe(file, opts)
  if (!o) return null
  try {
    if (opts.maxBytes === undefined) return fs.readFileSync(o.fd)
    const { bytes, more } = readUpTo(o.fd, opts.maxBytes, o.size)
    return more ? null : bytes
  } catch {
    return null
  } finally {
    fs.closeSync(o.fd)
  }
}

/** The text of `file` (utf8), opened with `openSafe`; null when it may not be read. */
export function readTextSafe(file, opts = {}) {
  return readSafe(file, opts)?.toString('utf8') ?? null
}

/** The start of `file` as text, at most `bytes` of it (a character the end cuts through is left out), opened with
 *  `openSafe`; null when it may not be read. For a text the reader cuts anyway, such as instructions. */
export function readTextHead(file, bytes, opts = {}) {
  const o = openSafe(file, opts)
  if (!o) return null
  try {
    const head = readUpTo(o.fd, bytes, o.size)
    return new TextDecoder().decode(head.bytes, { stream: head.more })
  } catch {
    return null
  } finally {
    fs.closeSync(o.fd)
  }
}

const warned = new Set()
/** One line in the log per file and reason. */
function leftOut(file, why) {
  const key = `${file}\0${why}`
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`[safefile] ${file} is left out: ${why}.`)
}

/** A settings file or .mcp.json as JSON, opened with `openSafe`, at most `maxBytes` (REPO_FILE_MAX for a repository's,
 *  OWN_FILE_MAX for the person's own); null when it is missing or cannot be used. One that is there but is not read (not
 *  a regular file, unreadable, too big, not JSON) is never dropped silently: one line in the log per file and reason. */
export function readJsonFile(file, maxBytes = REPO_FILE_MAX) {
  const o = openSafe(file)
  if (!o) {
    let st
    try {
      st = fs.statSync(file, { throwIfNoEntry: false })
    } catch (e) {
      leftOut(file, e.code ?? 'it may not be read')
      return null
    }
    if (st) leftOut(file, st.isFile() ? 'it may not be read' : 'not a regular file')
    return null
  }
  let text
  try {
    const { bytes, more } = o.size > maxBytes ? { more: true } : readUpTo(o.fd, maxBytes, o.size)
    if (more) {
      leftOut(file, `more than ${maxBytes} bytes, more than a settings file may have`)
      return null
    }
    text = bytes.toString('utf8')
  } catch (e) {
    leftOut(file, e.code ?? 'it may not be read')
    return null
  } finally {
    fs.closeSync(o.fd)
  }
  try {
    return JSON.parse(text)
  } catch {
    leftOut(file, 'not JSON')
    return null
  }
}
