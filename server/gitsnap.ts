// Code rewind for every engine (docs: CLAUDE.md "Rewind, fork, queued messages"). Claude Code keeps its own file
// checkpoints (rewindFiles); Codex, Antigravity, ACP agents and the loop do not. For them Taskdesk takes a snapshot of
// the task's git checkout before each turn a message starts: a commit of the whole working tree (tracked and untracked
// files, never ignored ones) made in a temporary index and kept under a hidden ref, refs/taskdesk/rewind/<task>/<time>.
// HEAD, the branch, the person's index and the working tree stay as they are. A rewind with "restore code" brings every
// file back to that snapshot: changed and deleted files come back, files made since then go (only files git sees, so
// ignored ones are never touched), HEAD stays. The scripts run as the task's owner (runner.ts); this file is pure and
// tested in gitsnap.test.ts with real git.
import { sq } from './places.ts';

/** How many snapshots a task keeps per checkout (older refs are dropped at each new one). */
export const KEEP_SNAPSHOTS = 50;
/** Lines of these scripts start with this, so a login shell's own output (bash -l profiles) is skipped. */
const MARK = 'TDSNAP';

const safeTask = (taskId: string) => taskId.replace(/[^A-Za-z0-9_-]/g, '');
export const snapshotRefs = (taskId: string) => `refs/taskdesk/rewind/${safeTask(taskId)}`;

/** Shared head: go to the checkout's top, or say `nogit`. A temporary index from the real one (its stat cache makes
 *  `add -A` fast), never written back. */
const head = (dir: string) => [
  `cd ${sq(dir)} 2>/dev/null || { echo "${MARK} nogit"; exit 0; }`,
  `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "${MARK} nogit"; exit 0; }`,
  `top=$(git rev-parse --show-toplevel) && cd "$top" || { echo "${MARK} nogit"; exit 0; }`,
  `export GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0`,
  `idx=$(mktemp) || exit 1`,
  `trap 'rm -f "$idx" "$idx.snap"' EXIT`,
  `real=$(git rev-parse --git-path index)`,
  `if [ -f "$real" ]; then cp "$real" "$idx"; else rm -f "$idx"; fi`,
  `GIT_INDEX_FILE="$idx" git add -A . >/dev/null 2>&1 || { echo "${MARK} failed add"; exit 0; }`,
  `cur=$(GIT_INDEX_FILE="$idx" git write-tree) || { echo "${MARK} failed tree"; exit 0; }`,
];

/** For a restore: files the snapshot's own .gitignore files ignore leave the current tree, so a restore neither lists
 *  nor removes them, also when the agent changed or removed a .gitignore since then (`add -A` in `head` follows the
 *  rules of now: a `.env` that is no longer ignored would count as a file made since then). The snapshot's .gitignore
 *  files go into an empty folder, where `git check-ignore` reads them. A gone snapshot skips this (the restore says so
 *  next). */
const ignoredThen = (commit: string) => [
  `ign=$(mktemp -d) || exit 1`,
  `if GIT_INDEX_FILE="$idx.snap" git read-tree ${commit} 2>/dev/null; then`,
  `  GIT_INDEX_FILE="$idx.snap" git ls-files -z -- ':(glob)**/.gitignore' | GIT_INDEX_FILE="$idx.snap" git checkout-index --prefix="$ign/" -z --stdin`,
  `  gd=$(git rev-parse --absolute-git-dir)`,
  `  git diff --no-renames --name-only -z --diff-filter=D "$cur" ${commit} | (cd "$ign" && GIT_DIR="$gd" GIT_WORK_TREE="$ign" git check-ignore --no-index -z --stdin) | GIT_INDEX_FILE="$idx" git update-index -z --force-remove --stdin`,
  `  cur=$(GIT_INDEX_FILE="$idx" git write-tree) || { rm -rf "$ign"; echo "${MARK} failed tree"; exit 0; }`,
  `fi`,
  `rm -rf "$ign"`,
];

/** Takes a snapshot of the checkout that holds `dir`. Prints `TDSNAP ok <commit> <top>`, `TDSNAP nogit` or
 *  `TDSNAP failed <why>`. */
export function snapshotScript(dir: string, taskId: string, stamp = Date.now()): string {
  const refs = snapshotRefs(taskId);
  return [
    ...head(dir),
    `export GIT_AUTHOR_NAME=Taskdesk GIT_AUTHOR_EMAIL=taskdesk@localhost GIT_COMMITTER_NAME=Taskdesk GIT_COMMITTER_EMAIL=taskdesk@localhost`,
    `p=$(git rev-parse -q --verify HEAD^{commit} 2>/dev/null)`,
    `c=$(git commit-tree "$cur" \${p:+-p "$p"} -m 'Taskdesk rewind point' 2>/dev/null) || { echo "${MARK} failed commit"; exit 0; }`,
    `git update-ref ${sq(`${refs}/${stamp}`)} "$c" || { echo "${MARK} failed ref"; exit 0; }`,
    // The newest KEEP_SNAPSHOTS stay (the stamp is the time, so the name sorts by age).
    `git for-each-ref --format='%(refname)' ${sq(`${refs}/`)} | sort -t/ -k5,5n | awk -v k=${KEEP_SNAPSHOTS} '{ a[NR] = $0 } END { for (i = 1; i <= NR - k; i++) print a[i] }' | while read -r r; do git update-ref -d "$r"; done`,
    `printf '%s ok %s %s\\n' ${MARK} "$c" "$top"`,
  ].join('\n');
}

/** The files that differ between now and the snapshot (`dry`), or brings them back. Prints `TDSNAP n <path>` per file,
 *  `TDSNAP stat <ins> <del>`, then `TDSNAP done`, or `TDSNAP gone` (the snapshot is not there any more), `nogit`, or
 *  `failed <why>`. */
export function restoreScript(top: string, commit: string, dry: boolean): string {
  if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new Error('Not a snapshot.');
  return [
    ...head(top),
    ...ignoredThen(commit),
    `git cat-file -e ${commit}^{commit} 2>/dev/null || { echo "${MARK} gone"; exit 0; }`,
    `git diff --no-renames --name-only -z "$cur" ${commit} | while IFS= read -r -d '' f; do printf '%s n %s\\n' ${MARK} "$f"; done`,
    `git diff --no-renames --numstat "$cur" ${commit} | awk -v m=${MARK} '{ if ($1 != "-") { i += $1; d += $2 } } END { printf "%s stat %d %d\\n", m, i, d }'`,
    ...(dry
      ? []
      : [
          // Files the snapshot does not have (made since then): removed. Files it has: written from it.
          `git diff --no-renames --name-only -z --diff-filter=D "$cur" ${commit} | while IFS= read -r -d '' f; do rm -f -- "$f"; done`,
          `GIT_INDEX_FILE="$idx.snap" git read-tree ${commit} || { echo "${MARK} failed read"; exit 0; }`,
          `git diff --no-renames --name-only -z --diff-filter=d "$cur" ${commit} | GIT_INDEX_FILE="$idx.snap" git checkout-index -f -z --stdin || { echo "${MARK} failed write"; exit 0; }`,
        ]),
    `echo "${MARK} done"`,
  ].join('\n');
}

/** A task's snapshot refs go (archive, delete). Prints `TDSNAP done` or `TDSNAP nogit`. */
export function pruneScript(dir: string, taskId: string): string {
  const refs = snapshotRefs(taskId);
  return [
    `cd ${sq(dir)} 2>/dev/null || { echo "${MARK} nogit"; exit 0; }`,
    `git rev-parse --is-inside-work-tree >/dev/null 2>&1 || { echo "${MARK} nogit"; exit 0; }`,
    `git for-each-ref --format='%(refname)' ${sq(`${refs}/`)} | while read -r r; do git update-ref -d "$r"; done`,
    `echo "${MARK} done"`,
  ].join('\n');
}

// A pty (the wrapper's run as the person) ends lines with \r\n.
const lines = (out: string) => out.split(/\r?\n/).filter((l) => l.startsWith(`${MARK} `)).map((l) => l.slice(MARK.length + 1));

export type Snapshot = { commit: string; top: string };
/** The snapshot a script printed; null: no git checkout or it failed. */
export function parseSnapshot(out: string): Snapshot | null {
  for (const l of lines(out)) {
    const m = /^ok ([0-9a-f]{40,64}) (.+)$/.exec(l);
    if (m) return { commit: m[1], top: m[2] };
  }
  return null;
}

export type Restore = { canRewind: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number };
/** What a restore script printed, as the rewind dialog shows it (the same shape as Claude Code's rewindFiles). */
export function parseRestore(out: string): Restore {
  const ls = lines(out);
  if (ls.includes('gone')) return { canRewind: false, error: 'The snapshot of the code for this message is gone (its git refs were removed).' };
  if (ls.includes('nogit')) return { canRewind: false, error: 'The task folder is no longer a git checkout.' };
  const failed = ls.find((l) => l.startsWith('failed'));
  if (failed || !ls.includes('done')) return { canRewind: false, error: `Taskdesk could not restore the code (${failed ? failed.slice(7) : 'no answer from git'}).` };
  const files = ls.filter((l) => l.startsWith('n ')).map((l) => l.slice(2));
  const stat = /^stat (\d+) (\d+)$/.exec(ls.find((l) => l.startsWith('stat ')) ?? '');
  return { canRewind: true, filesChanged: files, insertions: stat ? Number(stat[1]) : 0, deletions: stat ? Number(stat[2]) : 0 };
}
