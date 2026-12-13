// Where a file lives in git: its checkout, the repository all worktrees share, and the branch. Pure fs reads, no git
// process. streams.ts uses it for the merge check; store.ts stamps each edit with the branch it was made on.
import fs from 'node:fs';
import path from 'node:path';
import { readTextSafe } from './safefile.ts';

/** The tools that change a file (their events carry `file`). */
export const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export type GitPlace = { root: string; repo: string; branch: string | null };

/** A small git file, read without blocking (safefile.ts): the folder is a person's, and a FIFO in place of .git/HEAD
 *  would otherwise hang the whole service on its open. */
const small = (f: string) => readTextSafe(f, { maxBytes: 64 * 1024 });

/** The git checkout a folder is in: its top folder, the repository all its worktrees share, and the branch. Null
 *  when the folder is in no checkout or cannot be read (another person's home in multiplayer). */
export function gitOf(dir: string): GitPlace | null {
  let d = path.resolve(dir);
  for (let i = 0; i < 64; i++) {
    const dotgit = path.join(d, '.git');
    let st: fs.Stats | null = null;
    try {
      st = fs.statSync(dotgit);
    } catch {
      // not here, go up
    }
    if (st) {
      try {
        let gitDir = dotgit;
        let common = dotgit;
        if (st.isFile()) {
          const m = /^gitdir:\s*(.+)$/m.exec(small(dotgit) ?? '');
          if (!m) return null;
          gitDir = path.resolve(d, m[1].trim());
          try {
            common = path.resolve(gitDir, (small(path.join(gitDir, 'commondir')) ?? '').trim() || '.');
          } catch {
            common = gitDir;
          }
        }
        let branch: string | null = null;
        try {
          branch = /^ref: refs\/heads\/(.+)$/.exec((small(path.join(gitDir, 'HEAD')) ?? '').trim())?.[1] ?? null;
        } catch {
          // no HEAD readable
        }
        return { root: d, repo: path.resolve(common), branch };
      } catch {
        return null;
      }
    }
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
  return null;
}

/** Branch names every repository may use as its trunk. */
const TRUNKS = new Set(['main', 'master', 'trunk', 'develop', 'dev']);

/** Whether a branch is the repository's trunk (its origin's default branch, or a usual trunk name). Many tasks change
 *  files on the trunk of one checkout at once without being the same work, so the trunk never makes two tasks one. */
export function isTrunk(repo: string, branch: string | null): boolean {
  if (!branch) return false;
  if (TRUNKS.has(branch)) return true;
  try {
    const head = /^ref: refs\/remotes\/[^/]+\/(.+)$/.exec((small(path.join(repo, 'refs', 'remotes', 'origin', 'HEAD')) ?? '').trim())?.[1];
    return head === branch;
  } catch {
    return false;
  }
}
