#!/usr/bin/env node
// taskdesk leftovers-reminder: tells a coordinator session when finished work left dev servers,
// containers or worktrees behind (lib/leftovers.mjs). Claude Code runs it on Stop and on
// UserPromptSubmit (lib/hooks.mjs; profiles/team turns it on). Never blocks, never cleans anything.
//
// Only in a coordinator session (the transcript used `taskdesk status` or `/subagents`).
// Stop: at most one scan per 5 minutes and session, offline (no gh, no network; PR states from the last
// online scan). When it finds orphaned items and the last reminder for this session is 30 minutes or
// more ago, it prints one line for the user (JSON systemMessage, exit 0) and keeps the same line for
// the next UserPromptSubmit, which adds it to Claude's context once. Anything unexpected: silent.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { counts, scan, summary } from '../lib/leftovers.mjs'
import { CONFIG_DIR, readJson, writeJson } from '../lib/util.mjs'
import { isCoordinatorText } from './status-reminder.mjs'

export const REMIND_MIN = 30
export const SCAN_MIN = 5
const STATE = path.join(CONFIG_DIR, 'leftovers-reminder.json')

export const reminderLine = items =>
  `taskdesk leftovers: ${summary(items)} (left by finished work). Run \`taskdesk leftovers\` to see them and \`taskdesk leftovers --clean\` to stop the orphaned ones (by PID, docker stop, git worktree remove).`

/**
 * The hook's decision for one event. `state` is the per-session record ({ scanAt, remindedAt, pending })
 * and is changed in place; `scanItems` runs the scan. Returns { stdout, systemMessage } (both optional).
 */
export function decide({ event, state, now = Date.now(), scanItems }) {
  if (event === 'UserPromptSubmit') {
    if (!state.pending) return {}
    const line = state.pending
    delete state.pending
    return { stdout: `${line}\n` }
  }
  if (event !== 'Stop') return {}
  if (state.scanAt && now - state.scanAt < SCAN_MIN * 60000) return {}
  state.scanAt = now
  const items = scanItems()
  if (!counts(items).orphan) {
    delete state.pending
    return {}
  }
  if (state.remindedAt && now - state.remindedAt < REMIND_MIN * 60000) return {}
  state.remindedAt = now
  const line = reminderLine(items)
  state.pending = line
  return { systemMessage: line }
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
  if (!input.session_id || !input.transcript_path) return 0
  let text
  try {
    text = fs.readFileSync(input.transcript_path, 'utf8')
  } catch {
    return 0
  }
  if (!isCoordinatorText(text)) return 0
  const all = readJson(STATE, {})
  const state = (all[input.session_id] ??= {})
  let out
  try {
    out = decide({ event, state, scanItems: () => scan({ offline: true }).items })
  } catch {
    return 0
  }
  delete all[input.session_id]
  all[input.session_id] = state // most recent last; keep the last 50 sessions
  const ids = Object.keys(all)
  for (const id of ids.slice(0, Math.max(0, ids.length - 50))) delete all[id]
  try {
    writeJson(STATE, all)
  } catch {}
  if (out.stdout) process.stdout.write(out.stdout)
  if (out.systemMessage) process.stdout.write(JSON.stringify({ systemMessage: out.systemMessage }))
  return 0
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) process.exit(main())
