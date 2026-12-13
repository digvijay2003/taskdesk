// The files of a task's folder for the side pane (Files, Changes, the file view): list a folder, read a text file,
// save an edited one, and the folder's git changes. Everything runs as the task's owner: on a shared server through
// the run-as wrapper (the service may not read a person's home as itself), else with the service's own rights (one
// person: the service is that person). A path never leaves the task's folder: the check is on the real path (after
// symlinks), on the side that reads, so a link inside the folder that points out of it is refused too.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { cleanEnv } from './env.ts';
import { runAs, type RunAsPerson } from './runas.ts';

export const MAX_READ = 1024 * 1024;
export const MAX_DIFF = 512 * 1024;
const MAX_ENTRIES = 2000;

export type FileEntry = { name: string; dir: boolean; size: number };
export type FileList = { kind: 'dir'; path: string; entries: FileEntry[]; more: boolean };
export type FileText = { kind: 'file'; path: string; size: number; text: string | null; binary: boolean; tooBig: boolean; mtime: number };
export type FileChange = { path: string; status: string };
export type Changes = { repo: boolean; files: FileChange[]; diff: string; cut: boolean };

export class FileError extends Error {
  code: number;
  constructor(code: number, msg: string) {
    super(msg);
    this.code = code;
  }
}

/** A relative path inside the folder: no absolute path, no `..` step, no NUL. "" is the folder itself. */
export function cleanRel(rel: unknown): string {
  const s = typeof rel === 'string' ? rel : '';
  if (s.includes('\0')) throw new FileError(400, 'Bad path.');
  const parts = s.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..') || s.startsWith('/')) throw new FileError(400, 'The path must stay inside the task folder.');
  return parts.join('/');
}

/** True when `real` is `root` or below it (both real paths). */
export function inside(root: string, real: string): boolean {
  return real === root || real.startsWith(root.endsWith('/') ? root : root + '/');
}

/** Binary when the first 8 KB hold a NUL byte (git's own rule). */
export function looksBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8192).includes(0);
}

/** `find -printf '%y\t%s\t%f\0'` output to entries: folders first, then A-Z (case-insensitive). */
export function parseListing(out: string): FileEntry[] {
  const entries: FileEntry[] = [];
  for (const rec of out.split('\0')) {
    if (!rec) continue;
    const [y, size, ...rest] = rec.split('\t');
    const name = rest.join('\t');
    if (!name) continue;
    entries.push({ name, dir: y === 'd', size: Number(size) || 0 });
  }
  return sortEntries(entries);
}

export function sortEntries(entries: FileEntry[]): FileEntry[] {
  return entries.sort((a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })));
}

/** `git status --porcelain=v1 -z` to changes (a rename names the new path). */
export function parseStatus(out: string): FileChange[] {
  const recs = out.split('\0');
  const files: FileChange[] = [];
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (r.length < 4) continue;
    const xy = r.slice(0, 2);
    files.push({ path: r.slice(3), status: xy === '??' ? '??' : xy.trim() || xy });
    if (/[RC]/.test(xy)) i++; // the old path follows as its own record; a rename git sees only in the work tree (mv, then git add -N) has its R second
  }
  return files;
}

// ---- the person's side (shared server): one small bash script per call, run as them ----

// A login shell may print something of its own first (a profile's echo): the output starts after this line.
export const MARK = '\x1etaskdesk-files\x1e';

// $1 = root, $2 = relative path. Prints nothing and exits 3 when the real path leaves the root, 4 when it is missing.
const RESOLVE = `root=$(realpath -e -- "$1") || exit 4
p=$(realpath -e -- "$1/$2") || exit 4
case "$p" in "$root"|"$root"/*) ;; *) exit 3 ;; esac
printf '%s\n' '${MARK}'`;

export const SCRIPTS = {
  list: `${RESOLVE}
[ -d "$p" ] || exit 5
find "$p" -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\0' 2>/dev/null | head -z -n ${MAX_ENTRIES + 1}`,
  read: `${RESOLVE}
[ -f "$p" ] || exit 5
stat -c '%s %Y' -- "$p" || exit 6
head -c ${MAX_READ + 1} -- "$p"`,
  // Only an existing regular file: the pane edits, it does not create files.
  // Refused (7) when the file changed since the editor read it ($3, seconds; empty = no check). The text goes to a
  // temporary file next to it first, then replaces it in one step (a cut-off save never leaves half a file).
  write: `${RESOLVE}
[ -f "$p" ] && [ -w "$p" ] || exit 5
[ -z "$3" ] || [ "$(stat -c %Y -- "$p")" = "$3" ] || exit 7
t=$(mktemp -- "$(dirname -- "$p")/.taskdesk-save.XXXXXX") || exit 6
if cat > "$t" && chmod --reference="$p" -- "$t" && mv -f -- "$t" "$p"; then stat -c '%s %Y' -- "$p"; else rm -f -- "$t"; exit 6; fi`,
};

type Out = { code: number | null; out: Buffer };

function runPerson(person: RunAsPerson, mode: 'pty' | 'git', argv: string[], cwd: string, input?: string | Buffer, timeoutMs = 10_000): Promise<Out> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof runAs>;
    try {
      child = runAs(person, mode, argv, { cwd });
    } catch {
      return resolve({ code: null, out: Buffer.alloc(0) });
    }
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout?.on('data', (d: Buffer) => {
      size += d.length;
      if (size <= MAX_READ + MAX_DIFF + 65536) chunks.push(d);
    });
    child.stderr?.resume();
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.once('error', () => {
      clearTimeout(timer);
      resolve({ code: null, out: Buffer.alloc(0) });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: afterMark(Buffer.concat(chunks), mode === 'pty') });
    });
    child.stdin?.end(input ?? '');
  });
}

/** The script's own output: what follows the MARK line (git mode prints no mark). */
export function afterMark(out: Buffer, marked: boolean): Buffer {
  if (!marked) return out;
  const m = out.indexOf(MARK + '\n');
  return m < 0 ? Buffer.alloc(0) : out.subarray(m + MARK.length + 1);
}

function scriptError(code: number | null): FileError {
  if (code === 3) return new FileError(403, 'The path must stay inside the task folder.');
  if (code === 4) return new FileError(404, 'Not found.');
  if (code === 5) return new FileError(400, 'Not a file you can open here.');
  if (code === 7) return new FileError(409, 'The file changed on disk since you opened it. Reload it first.');
  return new FileError(500, 'Could not read the folder.');
}

function fileOf(rel: string, head: string, body: Buffer): FileText {
  const [size, mtime] = head.split(' ').map(Number);
  const tooBig = size > MAX_READ || body.length > MAX_READ;
  const binary = looksBinary(body);
  return { kind: 'file', path: rel, size: size || body.length, text: binary || tooBig ? null : body.toString('utf8'), binary, tooBig, mtime: (mtime || 0) * 1000 };
}

// ---- the service's own side (one person) ----

function realIn(root: string, rel: string): string {
  let rootReal: string;
  let real: string;
  try {
    rootReal = fs.realpathSync(root);
    real = fs.realpathSync(path.join(root, rel));
  } catch {
    throw new FileError(404, 'Not found.');
  }
  if (!inside(rootReal, real)) throw new FileError(403, 'The path must stay inside the task folder.');
  return real;
}

/** The folder `rel` of `root`, or the text of the file `rel`. */
export async function readPath(person: RunAsPerson | undefined, root: string, relIn: unknown): Promise<FileList | FileText> {
  const rel = cleanRel(relIn);
  if (person) {
    const l = await runPerson(person, 'pty', ['-c', SCRIPTS.list, 'td-list', root, rel], root);
    if (l.code === 0) {
      const entries = parseListing(l.out.toString('utf8'));
      return { kind: 'dir', path: rel, entries: entries.slice(0, MAX_ENTRIES), more: entries.length > MAX_ENTRIES };
    }
    if (l.code !== 5) throw scriptError(l.code);
    const r = await runPerson(person, 'pty', ['-c', SCRIPTS.read, 'td-read', root, rel], root);
    if (r.code !== 0) throw scriptError(r.code);
    const nl = r.out.indexOf(10);
    return fileOf(rel, r.out.subarray(0, nl).toString('utf8'), r.out.subarray(nl + 1));
  }
  const real = realIn(root, rel);
  const st = fs.statSync(real);
  if (st.isDirectory()) {
    const all: FileEntry[] = [];
    const dir = fs.opendirSync(real);
    try {
      for (let d = dir.readSync(); d && all.length <= MAX_ENTRIES; d = dir.readSync()) {
        let size = 0;
        let isDir = d.isDirectory();
        try {
          const s = fs.statSync(path.join(real, d.name));
          size = s.size;
          isDir = s.isDirectory();
        } catch {}
        all.push({ name: d.name, dir: isDir, size });
      }
    } finally {
      dir.closeSync();
    }
    const entries = sortEntries(all);
    return { kind: 'dir', path: rel, entries: entries.slice(0, MAX_ENTRIES), more: entries.length > MAX_ENTRIES };
  }
  if (!st.isFile()) throw new FileError(400, 'Not a file you can open here.');
  // Non-blocking and checked on the open handle: a file swapped for a FIFO in between never blocks the service.
  const fd = openRegular(real, fs.constants.O_RDONLY);
  try {
    const fst = fs.fstatSync(fd);
    const buf = Buffer.alloc(Math.min(fst.size, MAX_READ + 1));
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    return fileOf(rel, `${fst.size} ${Math.floor(fst.mtimeMs / 1000)}`, buf.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
}

function openRegular(real: string, flags: number): number {
  let fd: number;
  try {
    fd = fs.openSync(real, flags | fs.constants.O_NONBLOCK | fs.constants.O_NOFOLLOW);
  } catch {
    throw new FileError(400, 'Not a file you can open here.');
  }
  if (!fs.fstatSync(fd).isFile()) {
    fs.closeSync(fd);
    throw new FileError(400, 'Not a file you can open here.');
  }
  return fd;
}

/** Save the text of an existing file (the file view's autosave). `since` is the time (ms) the editor read it: a file
 *  changed on disk after that (the agent edited it) is not overwritten (409). Returns its new size and time. */
export async function writePath(person: RunAsPerson | undefined, root: string, relIn: unknown, text: unknown, since?: unknown): Promise<{ size: number; mtime: number }> {
  const sinceSec = typeof since === 'number' && since > 0 ? Math.floor(since / 1000) : null;
  const rel = cleanRel(relIn);
  if (!rel) throw new FileError(400, 'Name a file.');
  if (typeof text !== 'string') throw new FileError(400, 'No text to save.');
  if (Buffer.byteLength(text) > MAX_READ) throw new FileError(413, 'The file is too big to save here.');
  if (person) {
    const r = await runPerson(person, 'pty', ['-c', SCRIPTS.write, 'td-write', root, rel, sinceSec === null ? '' : String(sinceSec)], root, text);
    if (r.code !== 0) throw scriptError(r.code);
    const [size, mtime] = r.out.toString('utf8').trim().split(' ').map(Number);
    return { size, mtime: mtime * 1000 };
  }
  const real = realIn(root, rel);
  const fd = openRegular(real, fs.constants.O_RDONLY);
  let mode: number;
  try {
    const st = fs.fstatSync(fd);
    if (sinceSec !== null && Math.floor(st.mtimeMs / 1000) !== sinceSec) throw new FileError(409, 'The file changed on disk since you opened it. Reload it first.');
    mode = st.mode & 0o7777;
  } finally {
    fs.closeSync(fd);
  }
  const tmp = path.join(path.dirname(real), `.taskdesk-save.${process.pid}.${Date.now()}`);
  try {
    fs.writeFileSync(tmp, text, { mode, flag: 'wx' });
    fs.renameSync(tmp, real);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  const after = fs.statSync(real);
  return { size: after.size, mtime: Math.floor(after.mtimeMs / 1000) * 1000 };
}

/** git as the service (one person): without the service's keys in its environment, the output capped like runPerson. */
function gitHere(cwd: string, args: string[]): Promise<Out> {
  return new Promise((resolve) => {
    const child = spawn('git', ['-C', cwd, ...args], { env: cleanEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size <= MAX_DIFF + 65536) chunks.push(d);
    });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    child.once('error', () => {
      clearTimeout(timer);
      resolve({ code: null, out: Buffer.alloc(0) });
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, out: Buffer.concat(chunks) });
    });
  });
}

// No hooks, fsmonitor or text conversion of the repository's config run for the pane: reading changes runs nothing.
const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '--no-pager'];

/** The folder's uncommitted changes: the changed files and the diff against HEAD (cut at MAX_DIFF). */
export async function changesOf(person: RunAsPerson | undefined, cwd: string): Promise<Changes> {
  const git = (args: string[]) => (person ? runPerson(person, 'git', [...SAFE_GIT, ...args], cwd) : gitHere(cwd, [...SAFE_GIT, ...args]));
  const st = await git(['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  if (st.code !== 0) return { repo: false, files: [], diff: '', cut: false };
  const files = parseStatus(st.out.toString('utf8'));
  // Against HEAD (staged and unstaged together); a repository without a commit yet has no HEAD: the staged diff then.
  let d = await git(['diff', 'HEAD', '--no-color', '--no-ext-diff', '--no-textconv', '-M']);
  if (d.code !== 0) d = await git(['diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv']);
  const cut = d.out.length > MAX_DIFF;
  return { repo: true, files, diff: d.out.subarray(0, MAX_DIFF).toString('utf8'), cut };
}
