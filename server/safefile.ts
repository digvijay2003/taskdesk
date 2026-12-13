// Reading a file a person controls, from the service itself. On a shared server the service runs as its own user and
// can read its secrets (/srv/taskdesk/secrets) and every person's group-readable files, while each person controls
// their home: a name the service checked can be a symlink or a FIFO by the time it opens it. So such a file is opened
// once, never through a link at its end (O_NOFOLLOW) and never blocking (O_NONBLOCK: a FIFO would hang the service's
// event loop), and every check runs on what was opened: a regular file, its real place from /proc (a folder on the
// way may have been swapped for a link since any realpath), its owner, its size. The caller reads from the open fd.
// Tested in safefile.test.ts.

import fs from 'node:fs';
import path from 'node:path';

export type Opened = { fd: number; /** The real path of what was opened. */ real: string; size: number; uid: number };

export type SafeOpts = {
  /** The file must really be one of these (real paths) or below one. Missing: anywhere. */
  roots?: string[];
  /** The file must belong to this uid (the person whose file it should be). */
  uid?: number;
  /** Larger files are refused. */
  maxBytes?: number;
};

/** Whether `file` is `root` or below it. */
export const isInside = (root: string, file: string) => file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** Opens `file` for reading the safe way (above), or null when it is missing, not a regular file, a link at its end,
 *  outside `roots`, someone else's or too large. Close the fd (`fs.closeSync`) when done. */
export function openSafe(file: string, opts: SafeOpts = {}): Opened | null {
  let real: string;
  try {
    real = fs.realpathSync(file);
  } catch {
    return null;
  }
  let fd: number;
  try {
    fd = fs.openSync(real, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  } catch {
    return null;
  }
  let keep = false;
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    if (opts.maxBytes !== undefined && st.size > opts.maxBytes) return null;
    if (opts.uid !== undefined && st.uid !== opts.uid) return null;
    // What was opened, not what the name points to now.
    const opened = process.platform === 'linux' ? fs.readlinkSync(`/proc/self/fd/${fd}`) : real;
    if (opts.roots && !opts.roots.some((r) => isInside(r, opened))) return null;
    keep = true;
    return { fd, real: opened, size: st.size, uid: st.uid };
  } catch {
    return null;
  } finally {
    if (!keep) fs.closeSync(fd);
  }
}

/** The bytes of `file`, opened with `openSafe`; null when it may not be read. */
export function readSafe(file: string, opts: SafeOpts = {}): Buffer<ArrayBuffer> | null {
  const o = openSafe(file, opts);
  if (!o) return null;
  try {
    return fs.readFileSync(o.fd);
  } catch {
    return null;
  } finally {
    fs.closeSync(o.fd);
  }
}

/** The text of `file` (utf8), opened with `openSafe`; null when it may not be read. */
export function readTextSafe(file: string, opts: SafeOpts = {}): string | null {
  return readSafe(file, opts)?.toString('utf8') ?? null;
}
