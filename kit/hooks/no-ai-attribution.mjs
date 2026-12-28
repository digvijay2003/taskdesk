#!/usr/bin/env node
// taskdesk no-ai-attribution: a PreToolUse hook that stops AI mentions from reaching commits, PRs,
// issues, branch names and Slack messages. Claude Code runs it before Bash and MCP tool calls (matcher
// in lib/hooks.mjs) with the call as JSON on stdin. It only looks at calls that publish text:
//   Bash: git commit/tag/merge/branch/checkout -b/switch -c/push, gh pr/issue/release/api
//         (plus the file of `git commit -F <file>`)
//   MCP:  GitHub and Slack tools (anything with "github" or "slack" in the tool name)
// A hit exits 2: the call does not run, and stderr tells Claude what to remove. Everything else exits 0.
// Turned on by a profile that lists "no-ai-attribution" under "hooks" (profiles/team).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { commands, gitCall } from '../lib/shellcmd.mjs'

const TEXT = [
  [/co-authored-by:[^\n]*\b(claude|anthropic|copilot|chatgpt|openai)\b/i, 'Co-Authored-By line for an AI'],
  [/noreply@anthropic\.com/i, 'Anthropic noreply address'],
  [/generated (with|by|using) \[?(claude|chatgpt|copilot|an? ai\b|ai\b)/i, '"Generated with …" line'],
  [/claude\.(com|ai)\/(claude-)?code/i, 'Claude Code link'],
  [/\b(written|created|authored|drafted|made) (with|by|using) (claude|chatgpt|copilot|an ai\b|ai\b)/i, 'AI authorship note'],
  [/\bai[- ]generated\b/i, '"AI-generated" note'],
]
// Branch names like claude/fix-x (Claude Code's default prefix) or ai/…, as an argument of git or gh.
const BRANCH = /(^|[\s:'"=])(claude|ai|copilot)\/[\w.-]/i

const GIT = /\bgit\b[^\n|;&]*\b(commit|tag|merge|branch|checkout|switch|push)\b/
const GH = /\bgh\s+(pr|issue|release|api)\b/

/** The problems found in one tool call, as short labels; empty when it may run. */
export function check(call) {
  const name = call?.tool_name ?? ''
  const input = call?.tool_input ?? {}
  let text
  let branchy = false
  if (name === 'Bash') {
    const cmd = String(input.command ?? '')
    if (!GIT.test(cmd) && !GH.test(cmd)) return []
    text = cmd
    branchy = true
    // git commit -F msg.txt / --file=msg.txt, gh pr create --body-file body.md, gh release create --notes-file notes.md:
    // the text is in the file.
    const cwd = call.cwd ?? process.cwd()
    for (const c of commands(cmd, { cwd })) {
      const dir = (c.run[0] === 'git' ? gitCall(c).dir : c.dir) ?? cwd
      c.run.forEach((w, i) => {
        const m = /^(?:-F|--(?:file|body-file|notes-file)(?:=|$))(.*)$/.exec(w)
        if (!m) return
        try {
          text += `\n${fs.readFileSync(path.resolve(dir, m[1] || (c.run[i + 1] ?? '')), 'utf8')}`
        } catch {}
      })
    }
  } else if (/^mcp__/.test(name) && /github|slack/i.test(name)) {
    text = JSON.stringify(input)
    branchy = /github/i.test(name)
    // JSON escapes newlines; the patterns work on lines.
    text = text.replace(/\\n/g, '\n')
  } else return []
  const found = TEXT.filter(([re]) => re.test(text)).map(([, label]) => label)
  if (branchy && BRANCH.test(text)) found.push('branch name with an AI prefix (claude/…)')
  return found
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let call = {}
  try {
    call = JSON.parse(fs.readFileSync(0, 'utf8') || '{}')
  } catch {
    process.exit(0)
  }
  const found = check(call)
  if (found.length) {
    process.stderr.write(
      `Blocked by taskdesk (no-ai-attribution): ${found.join(', ')}. ` +
        'Commits, PRs, issues, branch names and Slack messages carry no mention of Claude or AI. ' +
        'Remove it (no Co-Authored-By line, no "Generated with" line, no claude/ branch) and run the call again.\n',
    )
    process.exit(2)
  }
  process.exit(0)
}
