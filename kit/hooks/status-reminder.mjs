#!/usr/bin/env node
// taskdesk status-reminder: keeps a coordinator session's status page current and its context small.
// Claude Code runs it on Stop and on UserPromptSubmit (lib/hooks.mjs; profiles/team turns it on).
//
// It only speaks in a coordinator session: STATUS.json exists, was changed today, and the session's
// transcript uses the status page or the coordinator skill (`taskdesk status`, `subagents`).
//
// Status page: it reminds Claude when STATUS.json is older than 10 minutes while items are "In
// progress", or when an "In progress" item names a PR (its `pr` field or "#123" in the title) that
// GitHub reports as MERGED or CLOSED (only if `gh` answers in time: at most 5 PRs and 3 seconds in all).
//
// Context (docs/token-budget.md, "compaction first, fresh session at a natural boundary"): the latest
// main-session context size from the transcript, against the auto-compact window (lib/context.mjs).
// From contextThreshold (default 50%, below the 55% auto-compact of the team profile) on, once per 10%
// step, compaction and session. Rotation is opt-in per person (rotationOn in lib/context.mjs: config
// `rotate`, else `"rotate": true` in an active profile; off by default):
//   - rotation on, nothing this session started still runs (no subagent, no background task): a
//     natural boundary. The coordinator rotates: handoff file and status page, a fresh coordinator
//     session with `taskdesk handoff --brief`, one line with the link to the user, then it stops here.
//   - rotation on, something still runs: no rotation (a fresh session would not get those
//     notifications); compaction keeps them, and the next boundary is the moment to rotate.
//   - rotation off: at a natural boundary only a short note on the next prompt (UserPromptSubmit, never
//     an extra turn on Stop): do not start a session yourself; the user may start one. Otherwise silent.
// Same account always; this never switches accounts.
// Stop: exit 2 with the reminder on stderr, so Claude gets it and takes one more turn (never twice in a
// row: stop_hook_active). UserPromptSubmit: the reminder goes to stdout, which Claude Code adds to the
// context; the prompt runs normally. Nothing to say, or anything unexpected: exit 0.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { statusFile } from '../lib/coordinator.mjs'
import { shortCount } from '../lib/count.mjs'
import { compactWindow, openTasks, rotationOn, runningAgents, scanTranscript } from '../lib/context.mjs'
import { CONFIG_DIR, HOME, readJson, writeJson } from '../lib/util.mjs'

export const STALE_MIN = 10
const MAX_PR_CHECKS = 5
export const DEFAULT_THRESHOLD = 50
const SEEN = path.join(CONFIG_DIR, 'context-reminders.json')

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const titleOf = it => (typeof it === 'string' ? it : (it?.title ?? it?.what ?? ''))

/** Whether this session acts as coordinator: it ran `taskdesk status` or the subagents skill. */
export const isCoordinatorText = t => t.includes('taskdesk status') || t.includes('dreamshift status') || /"skill"\s*:\s*"subagents"|<command-name>\/subagents</.test(t)

/** The 10% step reached at or above the threshold (50, 60, …), or null below it. */
export function contextStep(tokens, window, threshold = DEFAULT_THRESHOLD) {
  if (!tokens || !window) return null
  const pct = (tokens / window) * 100
  if (pct < threshold) return null
  return Math.max(threshold, Math.floor(pct / 10) * 10)
}

const k = n => shortCount(n)

/** The reminder at a natural boundary: rotate to a fresh coordinator session now. */
export function rotationMessage(tokens, window) {
  return (
    `taskdesk status-reminder: context at ${Math.round((tokens / window) * 100)}% (${k(tokens)} of ${k(window)} tokens), and nothing this session started still runs. This is a natural boundary: rotate to a fresh coordinator session now, on the same account.\n` +
    '1. Start no new agents, monitors or waves in this session.\n' +
    '2. Refresh the handoff file (`taskdesk status handoff`: done, running, next steps, rules, open questions) and the status page (`taskdesk status`).\n' +
    '3. Start the fresh coordinator session yourself, with the output of `taskdesk handoff --brief` as its first message. Desktop app: the start_session tool, fresh context. Terminal: `taskdesk handoff --brief --open` (or run the line from `taskdesk handoff --brief --command`).\n' +
    '4. Tell the user in one line, with the link to the new session.\n' +
    '5. Then stop working in this session. Never switch the account for this.\n'
  )
}

/** The reminder while work still runs: no rotation now, compaction keeps the running work. */
export function waitMessage(tokens, window, running) {
  return (
    `taskdesk status-reminder: context at ${Math.round((tokens / window) * 100)}% (${k(tokens)} of ${k(window)} tokens), but ${running.join(', ')} started in this session still run${running.length === 1 ? 's' : ''}. ` +
    'Do not rotate now: their notifications only reach this session. Keep the handoff file and the status page current, so compaction loses nothing; ' +
    'rotate at the next natural boundary (after the merge round or release, when nothing started here still runs). Start no new long waves meanwhile.\n'
  )
}

/** Rotation off (the default): a note at a natural boundary; the coordinator never starts a session itself. */
export function suggestMessage(tokens, window) {
  return (
    `taskdesk status-reminder: context at ${Math.round((tokens / window) * 100)}% (${k(tokens)} of ${k(window)} tokens), and nothing this session started still runs: a natural boundary. ` +
    'Automatic rotation is off for this Mac (opt-in: `taskdesk setup --rotate`), so do not start a new session yourself and do not stop. ' +
    'Keep the handoff file and the status page current; auto-compact keeps the context small. If it fits, tell the user in one line that a fresh session (`taskdesk handoff --brief`) would be cheaper now.\n'
  )
}

/** What still runs that this session started, as short labels. */
export function runningWork(transcriptPath, text) {
  const agents = runningAgents(transcriptPath)
  const tasks = openTasks(text).filter(id => !agents.some(a => id.includes(a.id) || a.id.includes(id)))
  const out = []
  if (agents.length) out.push(`${agents.length} subagent${agents.length === 1 ? '' : 's'}`)
  if (tasks.length) out.push(`${tasks.length} background task${tasks.length === 1 ? '' : 's'}`)
  return out
}

/** The PR numbers an item names, with its repo if it has one. */
export function prsOf(it, repos = []) {
  const repo = it?.repo ?? (repos.length === 1 ? repos[0] : undefined)
  const nums = new Set()
  if (Number.isInteger(it?.pr)) nums.add(it.pr)
  for (const m of titleOf(it).matchAll(/(?:^|[\s(])#(\d{1,6})\b/g)) nums.add(Number(m[1]))
  return [...nums].map(n => ({ n, repo }))
}

/** gh's state of one PR (MERGED, CLOSED, OPEN) or undefined when gh is missing, slow or fails. */
export function prState({ n, repo }, cwd) {
  const args = ['pr', 'view', String(n), '--json', 'state', '--jq', '.state']
  if (repo) args.push('--repo', repo)
  const r = spawnSync('gh', args, { cwd, encoding: 'utf8', timeout: 3000 })
  if (r.error || r.status !== 0) return undefined
  return r.stdout.trim() || undefined
}

/** The reminder lines for this status (empty: all fine). */
export function findings(status, { mtimeMs, now = Date.now(), cwd, state = prState } = {}) {
  const out = []
  const progress = Array.isArray(status?.inProgress) ? status.inProgress : []
  const changed = Date.parse(status?.updatedAt ?? '') || mtimeMs || now
  const min = Math.floor((now - changed) / 60000)
  if (progress.length && min > STALE_MIN) out.push(`STATUS.json was last changed ${min} minutes ago while ${progress.length} item(s) are "In progress".`)
  const repos = Array.isArray(status?.repos) ? status.repos : []
  let checks = 0
  const until = Date.now() + 3000 // all gh calls together, so a turn never waits long
  for (const it of progress) {
    for (const pr of prsOf(it, repos)) {
      if (checks++ >= MAX_PR_CHECKS || Date.now() > until) break
      const st = state(pr, cwd)
      if (st === 'MERGED' || st === 'CLOSED') out.push(`"${titleOf(it)}" is still "In progress", but PR #${pr.n}${pr.repo ? ` (${pr.repo})` : ''} is ${st.toLowerCase()}.`)
    }
  }
  return out
}

export function message(lines) {
  return (
    'taskdesk status-reminder: the status page is out of date.\n' +
    lines.map(l => `- ${l}`).join('\n') +
    '\nUpdate it now with `taskdesk status` (move, done, add) so it matches reality: no merged PR in "In progress", no answered item in "Waiting for you".\n'
  )
}

/** Whether this reminder (session + key) is new; marks it as given. */
export function firstTime(session, key, file = SEEN) {
  if (!session) return false
  const seen = readJson(file, {})
  const keys = (seen[session] ??= [])
  if (keys.includes(key)) return false
  keys.push(key)
  delete seen[session]
  seen[session] = keys // most recent last
  const all = Object.keys(seen)
  for (const s of all.slice(0, Math.max(0, all.length - 50))) delete seen[s]
  writeJson(file, seen)
  return true
}

/** The context reminder for one coordinator session, or '' (state in context-reminders.json). */
export function contextReminder({ sessionId, transcriptPath, text, settings, config, env = process.env, seenFile = SEEN, event = 'Stop', rotate = rotationOn(config) }) {
  const scan = scanTranscript(text)
  if (!scan.tokens) return ''
  const window = compactWindow({ model: scan.model, settings, env, config })
  const step = contextStep(scan.tokens, window, config.contextThreshold ?? DEFAULT_THRESHOLD)
  if (step == null) return ''
  const running = runningWork(transcriptPath, text)
  if (!rotate) {
    // Nothing to plan around while work runs; the note waits for the next prompt (no extra turn on Stop).
    if (running.length || event === 'Stop') return ''
    return firstTime(sessionId, `${scan.compactions.length}:${step}:suggest`, seenFile) ? suggestMessage(scan.tokens, window) : ''
  }
  const key = `${scan.compactions.length}:${step}:${running.length ? 'wait' : 'rotate'}`
  if (!firstTime(sessionId, key, seenFile)) return ''
  return running.length ? waitMessage(scan.tokens, window, running) : rotationMessage(scan.tokens, window)
}

function main() {
  let input = {}
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  } catch {
    return 0
  }
  const event = input.hook_event_name ?? 'Stop'
  if (event === 'Stop' && input.stop_hook_active) return 0
  const file = statusFile()
  let st
  try {
    st = fs.statSync(file)
  } catch {
    return 0
  }
  if (!sameDay(new Date(st.mtimeMs), new Date())) return 0
  let text = null
  if (input.transcript_path) {
    try {
      text = fs.readFileSync(input.transcript_path, 'utf8')
    } catch {
      return 0
    }
    if (!isCoordinatorText(text)) return 0
  }
  let status
  try {
    status = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return 0
  }
  const lines = findings(status, { mtimeMs: st.mtimeMs, cwd: input.cwd })
  let out = lines.length ? message(lines) : ''
  if (text) {
    const config = readJson(path.join(CONFIG_DIR, 'config.json'), {})
    const settings = readJson(path.join(HOME, '.claude', 'settings.json'), {})
    out += contextReminder({ sessionId: input.session_id, transcriptPath: input.transcript_path, text, settings, config, event })
  }
  if (!out) return 0
  if (event === 'Stop') {
    process.stderr.write(out)
    return 2
  }
  process.stdout.write(out)
  return 0
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) process.exit(main())
