#!/usr/bin/env node
// taskdesk cua-background: a PreToolUse hook that keeps work on the Mac in the background while the person uses it.
// - Cua Driver (`mcp__cua-driver__*`, `mcp__cua_mac__*`): no foreground delivery, no desktop-scoped pointer or
//   keyboard actions, no bring_to_front, no set_window_frame (rule and reasons in lib/cuabackground.mjs, the same
//   rule Dreamshift's cua_mac proxy uses).
// - Only in a Dreamshift task on a Mac (TASKDESK_TASK is set; a person's own terminal session is not touched):
//   chrome-devtools `select_page` with `bringToFront` (it raises the person's Chrome; new tabs already open in the
//   background, the recipe passes --backgroundNewPages), and shell commands that bring an app to the front
//   (`open <url>`, `open -a <browser>`, AppleScript `activate`; the same rule as Dreamshift's run_on_mac). A command
//   the person asked to see on their screen right now passes with `TASKDESK_FRONT=1` in it.
// A hit exits 2: the call does not run, and stderr tells Claude how to stay in the background. Everything else exits 0.
// Turned on by a profile that lists "cua-background" under "hooks" (profiles/team). Its Bash and chrome-devtools
// matcher is registered only on a Mac (cuaBackgroundMatcher in lib/hooks.mjs).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bareTool, frontingCommand, realPointerUse, refusalText } from '../lib/cuabackground.mjs'

const CUA = /^mcp__(?:cua-driver|cua_mac|cua_driver|cua)__/
const DEVTOOLS = /^mcp__chrome-devtools__/

/** Why this tool call is refused, or null when it may run. `env` says whether it runs in a Dreamshift task on a Mac. */
export function check(call, env = { task: !!process.env.TASKDESK_TASK, mac: process.platform === 'darwin' }) {
  const name = String(call?.tool_name ?? '')
  if (CUA.test(name)) return realPointerUse(bareTool(name), call?.tool_input)
  if (!env.task || !env.mac) return null
  if (DEVTOOLS.test(name)) {
    if (bareTool(name) === 'select_page' && call?.tool_input?.bringToFront === true) return 'chrome-devtools select_page with bringToFront (it raises Chrome)'
    return null
  }
  if (name === 'Bash') {
    const cmd = String(call?.tool_input?.command ?? '')
    if (/\bTASKDESK_FRONT=1\b/.test(cmd)) return null
    return frontingCommand(cmd)
  }
  return null
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let call = {}
  try {
    call = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  } catch {
    process.exit(0)
  }
  const why = check(call)
  if (why) {
    const extra = call?.tool_name === 'Bash' ? ' Put a link for the person on your card instead; only when they asked to see it on their screen right now, add TASKDESK_FRONT=1 to the command.' : call?.tool_name?.startsWith?.('mcp__chrome-devtools__') ? ' Call select_page without bringToFront: the tab is selected for you all the same.' : ''
    process.stderr.write(`Blocked by taskdesk (cua-background): ${refusalText(why)}${extra}\n`)
    process.exit(2)
  }
  process.exit(0)
}
