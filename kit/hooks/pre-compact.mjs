#!/usr/bin/env node
// taskdesk pre-compact: runs before Claude Code compacts a coordinator session (PreCompact hook,
// lib/hooks.mjs; profiles/team turns it on). Compaction keeps running background agents and tasks, but
// its summary is lossy, so first the durable state is secured:
//   1. a timestamped snapshot of STATUS.json (STATUS-snapshot-<time>.json, the last 10 are kept). It
//      holds session and agent ids, so it stays local: in <coordinator state>/snapshots, never inside a
//      git work tree (if the state folder is in one, ~/.config/taskdesk/snapshots or ~/.cache/taskdesk/
//      snapshots instead). Nothing in the kit commits or pushes it. And
//   2. compact instructions on stdout, which Claude Code uses for the summary (hooks docs, "PreCompact
//      output"): what must survive, and where the handoff file and the snapshot are.
// Only in a coordinator session (STATUS.json changed today, and the transcript uses `taskdesk status`
// or the subagents skill). Never blocks compaction: always exit 0.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stateDir, statusFile } from '../lib/coordinator.mjs'
import { CACHE_DIR, CONFIG_DIR } from '../lib/util.mjs'
import { isCoordinatorText } from './status-reminder.mjs'

const KEEP = 10

export const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z').replace('T', '-')

/** True when `dir` (or the folder it would be created in) is inside a git work tree. */
export function insideGitTree(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return true
    if (path.dirname(d) === d) return false
  }
}

/** Where snapshots go: the first local folder that is not inside a git work tree (null: none). */
export function snapshotDir(candidates = [path.join(stateDir(), 'snapshots'), path.join(CONFIG_DIR, 'snapshots'), path.join(CACHE_DIR, 'snapshots')]) {
  return candidates.find(d => !insideGitTree(d)) ?? null
}

/** Writes the snapshot, drops old ones; returns its path. */
export function snapshot(status, dir, now = new Date()) {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `STATUS-snapshot-${stamp(now)}.json`)
  fs.writeFileSync(file, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o644 })
  const old = fs
    .readdirSync(dir)
    .filter(f => /^STATUS-snapshot-.*\.json$/.test(f))
    .sort()
  for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true })
  return file
}

export function instructions({ handoff, snap }) {
  return [
    'Compact instructions (taskdesk, coordinator session). Keep in the summary, exactly:',
    '- every agent and background task that still runs: its id, its task and the result it should report;',
    '- open PRs with their number, branch and state (CI, review, ready to merge);',
    '- decisions the user made today, in their words, and what the user approved;',
    '- questions to the user that are still open, and what waits for the user;',
    `- the handoff file: ${handoff}; the status page snapshot: ${snap}; read both after the compaction if anything is unclear;`,
    '- the rules of this session (coordinator mode, the project CLAUDE.md, the team rules).',
    'Drop: tool output already acted on, file contents, intermediate reasoning, finished agent reports beyond their result.',
  ].join('\n')
}

function main() {
  let input = {}
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  } catch {
    return
  }
  const file = statusFile()
  let st
  try {
    st = fs.statSync(file)
  } catch {
    return
  }
  if (new Date(st.mtimeMs).toDateString() !== new Date().toDateString()) return
  if (input.transcript_path) {
    try {
      if (!isCoordinatorText(fs.readFileSync(input.transcript_path, 'utf8'))) return
    } catch {
      return
    }
  }
  let status
  try {
    status = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return
  }
  const handoff = status.handoff ?? path.join(stateDir(), 'HANDOFF.md')
  let snap = '(not written)'
  try {
    const dir = snapshotDir()
    if (dir) snap = snapshot(status, dir)
  } catch {}
  process.stdout.write(`${instructions({ handoff, snap })}\n`)
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  try {
    main()
  } catch {}
  process.exit(0)
}
