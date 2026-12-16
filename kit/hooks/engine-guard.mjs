#!/usr/bin/env node
// taskdesk engine-guard: the PreToolUse checks of a Claude Code session, as one hook for engines that run hooks but not
// Claude Code's settings (Codex: runner.ts gives each Codex turn this hook in its `hooks.PreToolUse` config). It gets
// the call as JSON on stdin (Codex sends Claude Code's shape: tool_name Bash, tool_input.command, cwd, session_id) and
//   - refuses what the Bot's level does not allow (`--level <n>`, merge-needs-green's levelBlock: below 2 no merge,
//     below 3 no deploy), also without the team profile;
//   - checks a connector call through `connectors.call_tool` as that tool's own call too (as the agent loop does);
//   - runs every matching PreToolUse command hook of the person's and the project's Claude Code settings
//     (kit/lib/pretool.mjs, the same list and rules as the agent loop), so private-scan, pinned-installs,
//     no-ai-attribution and merge-needs-green refuse the same calls they refuse in a Claude Code session.
// A refusal exits 2 with the reason on stderr (the engine shows it to the agent); anything else exits 0. A hook that
// rewrites its call (updatedInput) cannot do that here: the call runs as the agent wrote it. It runs as whoever runs
// the engine (on a shared server the task's owner), so the hooks are the person's own.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { levelBlock } from './merge-needs-green.mjs'
import { matches, preToolHooks, runHook, unwrapCallTool } from '../lib/pretool.mjs'

/** The files of a Codex apply_patch call and the tool each stands for, with the text a hook may read: a file the patch
 *  adds is a Write (`content`); one it updates or deletes is an Edit (`old_string` is the lines it had, `new_string` the
 *  lines it has after the patch); a move also writes the new place. Paths are absolute, from the call's cwd. The patch
 *  is the call's text: "*** Add File: x", "*** Update File: x", "*** Move to: y", "*** Delete File: x", then its lines
 *  ("+" added, "-" removed, " " kept, "@@" starts a hunk). */
export function patchFiles(input, cwd) {
  const text = [input?.command, input?.input, input?.patch].find((x) => typeof x === 'string') ?? ''
  const out = []
  let cur = null
  let inUpdate = false
  const open = (tool, file) => (cur = { tool, file: path.resolve(cwd, file), before: [], after: [] }) && out.push(cur)
  for (const line of text.split(/\r?\n/)) {
    // Codex trims spaces before a header, except inside an update, where a line that starts with a space is kept text.
    const head = (inUpdate ? /^\*\*\* (Add File|Update File|Delete File|Move to): (.+?)\s*$/ : /^\s*\*\*\* (Add File|Update File|Delete File|Move to): (.+?)\s*$/).exec(line)
    if (head) {
      const [, kind, file] = head
      if (kind === 'Move to' && cur) out.push({ tool: 'Write', file: path.resolve(cwd, file), before: [], after: cur.after })
      else open(kind === 'Add File' ? 'Write' : 'Edit', file)
      inUpdate = kind === 'Update File' || (kind === 'Move to' && inUpdate)
    } else if (cur && !line.startsWith('*** ') && !line.startsWith('@@')) {
      if (line.startsWith('+')) cur.after.push(line.slice(1))
      else if (line.startsWith('-')) cur.before.push(line.slice(1))
      else if (line.startsWith(' ')) (cur.before.push(line.slice(1)), cur.after.push(line.slice(1)))
    }
  }
  return out.map((f) => ({ tool: f.tool, file: f.file, input: f.tool === 'Write' ? { file_path: f.file, content: f.after.join('\n') } : { file_path: f.file, old_string: f.before.join('\n'), new_string: f.after.join('\n') } }))
}

/** The check itself (tested): why the call is refused, or null. */
export async function guard(call, { level = '', hooks, env = process.env } = {}) {
  const tool = String(call?.tool_name ?? '')
  const input = call?.tool_input && typeof call.tool_input === 'object' ? call.tool_input : {}
  const cwd = typeof call?.cwd === 'string' && call.cwd ? call.cwd : process.cwd()
  // `connectors.call_tool` (server/enginemcp.ts) forwards to any connector tool: the target call is checked too, as
  // the agent loop does, so neither the Bot's level nor a hook for that tool is passed by going through the wrapper.
  const inner = unwrapCallTool(tool, input)
  for (const c of [{ tool, input }, inner]) {
    if (!c) continue
    const lvl = levelBlock({ tool_name: c.tool, tool_input: c.input, cwd }, level)
    if (lvl) return `Blocked by taskdesk (merge-needs-green): ${lvl}`
  }
  // Codex sends every file edit as apply_patch, with the patch as text. A hook written for Edit|Write
  // never sees that name, so each file of the patch is also checked as the Edit or Write call it stands for.
  const files = tool === 'apply_patch' ? patchFiles(input, cwd) : []
  for (const h of hooks ?? preToolHooks(cwd)) {
    // Never this hook again (a settings file that lists it would run it in a loop).
    if (/engine-guard\.mjs/.test(h.command)) continue
    // One run per call a hook matches: a hook that matches apply_patch itself (or *) runs once for the whole patch.
    const calls = matches(h.matcher, tool) ? [{ tool, input }] : files.filter((f) => matches(h.matcher, f.tool)).map((f) => ({ tool: f.tool, input: f.input }))
    if (inner && matches(h.matcher, inner.tool)) calls.push(inner)
    for (const c of calls) {
      const answer = await runHook(h, { session_id: call?.session_id ?? '', cwd, hook_event_name: 'PreToolUse', tool_name: c.tool, tool_input: c.input }, { cwd, env })
      if (answer?.block) return answer.block
    }
  }
  return null
}

const main = async () => {
  const i = process.argv.indexOf('--level')
  const level = i > 0 ? (process.argv[i + 1] ?? '') : ''
  let raw = ''
  for await (const d of process.stdin) raw += d
  let call
  try {
    call = JSON.parse(raw)
  } catch {
    process.exit(0)
  }
  const why = await guard(call, { level })
  if (why) {
    process.stderr.write(`${why}\n`)
    process.exit(2)
  }
  process.exit(0)
}

const self = () => {
  try {
    return fs.realpathSync(process.argv[1] ?? '') === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}
if (self()) main().catch(() => process.exit(0))
