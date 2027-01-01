#!/usr/bin/env node
// taskdesk merge-needs-green: a PreToolUse hook that stops a PR merge while its checks fail or still run.
// Branch protection needs a paid GitHub plan for private repos; this guards every agent's merge for free.
// Checked: `gh pr merge [<number|url|branch>] [-R owner/repo]` as a command (also `gh pr -R owner/repo merge`, gh by a
// full path or as `\gh`, and the REST call `gh api`/`curl` …/repos/<owner>/<repo>/pulls/<n>/merge), and the GitHub MCP tools
// `mcp__github*__merge_pull_request` (owner, repo, pullNumber; also the GitHub plugin's and the claude.ai connector's: githubTool). It asks `gh pr checks --json name,bucket`, only the
// required checks when the branch has any (`--required`; in dreamshiftdev/dreamshift the CI core, while iOS, Android,
// the design audit and the desktop builds run after the merge), else all of them:
// a check in "fail" or "cancel" blocks, one in "pending" blocks (wait with `gh pr checks <n> --watch --required --interval 60`).
// No checks, or gh cannot answer: the merge may run (the hook never blocks on its own error).
// A Mac build stands in for a slow macOS CI check that still runs: after the agent built and tested the PR's head commit
// on the person's Mac, it sets a commit status `mac-build/<check name>` = success on that commit (`MAC_BUILD` below).
// A check in "pending" with such a passing status no longer blocks; a failed check always blocks, and a new push needs
// a new Mac build (the status belongs to one commit).
// Bot levels: a Dreamshift Bot's session has TASKDESK_BOT_LEVEL (0 watch, 1 propose, 2 merge on green, 3 deploy). Below 2
// every PR merge is refused (also by GraphQL or by handing it to a merge queue, mergesOtherwise), below 3 every deploy
// or publish command (DEPLOY below). The Bot then asks on a card.
// Merge queue: in a repository with a `queue` label (`gh label list`; any gh error counts as none) a direct merge is
// refused for same-repo PRs into the default branch: the agent labels the PR `queue` and waits for the queue
// (dreamshiftdev/dreamshift: scripts/merge-queue). Forks, stacked PRs and emergency commands may still merge by hand.
// Cancelled runs: `gh run cancel`, the REST cancel and force-cancel calls (`gh api`/`curl` …/actions/runs/<id>/cancel)
// and the GitHub MCP `cancel_workflow_run` (or `actions_run_trigger` with a cancel method) are refused everywhere: builds and deploys run to the end. Only in an
// emergency: a command that starts with `TASKDESK_EMERGENCY=1` and names its reason in a `# comment` (isEmergency below).
// GitHub quota: `gh run watch` and `gh pr checks --watch` need `--interval 60` or more (watchBlock): every session of
// a gh login shares one REST quota.
// Turned on by a profile that lists "merge-needs-green" under "hooks" (profiles/team).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { commands } from '../lib/shellwords.mjs'

/** A GitHub MCP tool by its name: a server of its own (`mcp__github__…`, `mcp__github-acme__…`), the GitHub plugin's
 *  (Claude Code names a plugin's tools `mcp__plugin_<plugin>_<server>__…`: `mcp__plugin_github_github__…`) or the
 *  claude.ai connector (`mcp__claude_ai_GitHub__…`). */
export const githubTool = (name, tool) => new RegExp(String.raw`^mcp__(?:plugin_[^_]+_|claude_ai_)?github[^_]*__${tool}$`, 'i').test(name)

/** The PR a command merges (`gh pr merge`, or the REST merge call by `gh api` or curl): { target, repo }, or null. */
function mergeOf({ argv }) {
  if (argv[0] === 'curl' || (argv[0] === 'gh' && argv[1] === 'api')) {
    // The REST merge is a PUT; a GET on the same address only asks whether the PR is merged.
    const put = argv.some((w, i) => /^(?:-X|--method=|--request=)PUT$/i.test(w) || (/^(?:-X|--method|--request)$/.test(w) && /^PUT$/i.test(argv[i + 1] ?? '')))
    const m = put && argv.map((w) => /repos\/([^/\s]+\/[^/\s]+)\/pulls\/(\d+)\/merge\b/.exec(w)).find(Boolean)
    return m ? { target: m[2], repo: m[1] } : null
  }
  if (argv[0] !== 'gh' || argv[1] !== 'pr') return null
  const plain = []
  let repo = null
  for (let i = 2; i < argv.length; i++) {
    const w = argv[i]
    if (w === '-R' || w === '--repo') repo = argv[++i] ?? null
    else if (w.startsWith('--repo=')) repo = w.slice(7)
    else if (/^-(t|b|F|A|-subject|-body|-body-file|-author-email|-match-head-commit)$/.test(w)) i++
    else if (!w.startsWith('-')) plain.push(w)
  }
  return plain[0] === 'merge' ? { target: plain[1] ?? '', repo } : null
}

/** The merge a tool call does, with the folder it runs in: { target, repo, dir }, or null. */
function mergeIn(call) {
  const name = String(call?.tool_name ?? '')
  const input = call?.tool_input ?? {}
  const cwd = call?.cwd || process.cwd()
  if (githubTool(name, 'merge_pull_request')) {
    if (!input.owner || !input.repo || !input.pullNumber) return null
    return { target: String(input.pullNumber), repo: `${input.owner}/${input.repo}`, dir: cwd }
  }
  if (name !== 'Bash') return null
  for (const c of commands(input.command, { cwd })) {
    const m = mergeOf(c)
    if (m) return { ...m, dir: c.dir ?? cwd }
  }
  return null
}

/** The PR a tool call merges: { target, repo } (target '' = the current branch's PR), or null. */
export function mergeTarget(call) {
  const m = mergeIn(call)
  return m && { target: m.target, repo: m.repo }
}

/** Whether a command cancels a workflow run (`gh run cancel`, or the REST call by `gh api` or curl). */
const cancels = ({ argv }) =>
  (argv[0] === 'gh' && argv[1] === 'run' && argv[2] === 'cancel') ||
  ((argv[0] === 'curl' || (argv[0] === 'gh' && argv[1] === 'api')) && argv.some((w) => /actions\/runs\/[^/]+\/(?:force-)?cancel\b/.test(w)))

/** An emergency command: it starts with TASKDESK_EMERGENCY=1 and names its reason in a trailing `# comment`. */
export const isEmergency = (cmd) => /^\s*TASKDESK_EMERGENCY=1\s/.test(cmd) && /\s#\s*\S[^\n]*$/.test(cmd)

/** Why this call may not cancel a run, or null: only `TASKDESK_EMERGENCY=1 <command>  # <reason>` may. */
export function cancelBlock(call) {
  const name = String(call?.tool_name ?? '')
  const input = call?.tool_input ?? {}
  const how = 'Builds and deploys always run to the end. Only in an emergency (label the fix `queue:hotfix`): start the command with `TASKDESK_EMERGENCY=1` and name the reason in a comment, e.g. `TASKDESK_EMERGENCY=1 gh run cancel <id>  # <why>`.'
  if (githubTool(name, 'cancel_workflow_run')) return `no cancelling of workflow runs. ${how}`
  if (githubTool(name, 'actions_run_trigger') && /cancel/.test(String(input.method ?? ''))) return `no cancelling of workflow runs. ${how}`
  if (name !== 'Bash') return null
  const cmd = String(input.command ?? '')
  if (isEmergency(cmd) || !commands(cmd).some(cancels)) return null
  return `no cancelling of workflow runs. ${how}`
}

/** Watching a run or a PR's checks: `gh run watch` (polls every 3 s by default), `gh pr checks --watch` (10 s). */
const watches = ({ argv }) => argv[0] === 'gh' && ((argv[1] === 'run' && argv[2] === 'watch') || (argv[1] === 'pr' && argv[2] === 'checks' && argv.includes('--watch')))
export const MIN_INTERVAL = 60

/** Why this call may not watch at that pace, or null: every session of a gh login shares one REST quota (5000/h). */
export function watchBlock(call) {
  if (call?.tool_name !== 'Bash') return null
  const slow = commands(call?.tool_input?.command).filter(watches).some(({ argv }) => {
    const i = /(?:^|\s)(?:-i|--interval)[ =](\d+)\b/.exec(argv.join(' '))
    return !i || Number(i[1]) < MIN_INTERVAL
  })
  if (!slow) return null
  return `watching GitHub that often uses up the REST quota every session of this gh login shares (5000 calls an hour). Add \`--interval ${MIN_INTERVAL}\` (or more), or in a repository with a merge queue wait with its \`wait\` command.`
}

/** The repository a merge target names: its -R, else the owner/repo of a PR URL, else null (the cwd's). */
export function repoOf(t) {
  if (t.repo) return t.repo
  const m = /github\.com\/([^/\s]+\/[^/\s]+)\/pull\/\d+/.exec(t.target || '')
  return m ? m[1] : null
}

/** The refusal of a direct merge in a repository with a merge queue (labels: the repo's label names). pr: { base, fork,
 * head, trunk } from gh (null: unknown, never refused). The queue takes only same-repo PRs into the default branch, so
 * forks, stacked PRs and a back-merge of the trunk may still be merged by hand; so may an emergency command. */
export function queueBlock(t, labels, pr, command = '') {
  if (!Array.isArray(labels) || !labels.includes('queue')) return null
  if (!pr || !pr.trunk || pr.base !== pr.trunk || pr.fork || pr.head === pr.trunk) return null
  if (isEmergency(command)) return null
  const n = /(\d+)\/?$/.exec(t.target || '')?.[1] || '<n>'
  return `this repository merges through its merge queue: never merge by hand. Label the PR instead: \`gh pr edit ${n} --add-label queue\` (an urgent fix: \`queue:hotfix\`), then wait with \`node scripts/merge-queue/merge-queue.mjs wait ${n}\` (or the queue command the repo's CLAUDE.md names).`
}

/** Commands that ship to production or publish: deploy scripts and the usual deploy CLIs. */
export const DEPLOY = new RegExp(String.raw`(?:^|[\s;&|("'/])(?:update-server\.sh|public-publish\.sh|wrangler\s+(?:pages\s+)?deploy|vercel\b[^;&|\n]*--prod|fly\s+deploy|kamal\s+deploy|(?:pnpm|npm|yarn)\s+(?:run\s+)?deploy\b|gh\s+workflow\s+run\s+\S*deploy|git\s+push\s+(?:\S+\s+)*(?:heroku|production)\b)`)

/** A merge by another way than `gh pr merge` or the REST call: the GraphQL merge, enqueue or auto-merge mutations, and
 *  handing a PR to a merge queue (its `queue` label by gh, the REST labels call or a GitHub MCP tool, or the queue's
 *  own `enqueue` command). Only for the Bot levels: in a repository with a queue, labelling is how a PR merges. */
export function mergesOtherwise(call) {
  const name = String(call?.tool_name ?? '')
  const input = call?.tool_input ?? {}
  if (/^mcp__/.test(name) && githubTool(name, '\\w+') && Array.isArray(input.labels)) return input.labels.some((l) => /^queue\b/.test(String(l)))
  if (name !== 'Bash') return false
  const cmd = String(input.command ?? '')
  if (/\bgraphql\b/.test(cmd) && /\b(?:mergePullRequest|enqueuePullRequest|enablePullRequestAutoMerge)\b/.test(cmd)) return true
  // --add-label on an edit, --label on a new PR (on `gh pr list` it only filters).
  if (/--add-label(?:\s+|=)['"]?(?:[^\s'"]*,)?queue\b/.test(cmd)) return true
  if (/\b(?:pr|issue)\s+create\b[^;&|\n]*--label(?:\s+|=)['"]?(?:[^\s'"]*,)?queue\b/.test(cmd)) return true
  if (/issues\/\d+\/labels\b[^\n]*\bqueue\b/.test(cmd)) return true
  return /merge-queue\.mjs['"]?\s+enqueue\b/.test(cmd)
}

/** Why a Bot at this level may not run this call, or null. level: TASKDESK_BOT_LEVEL ('' = not a Bot). */
export function levelBlock(call, level) {
  if (level === undefined || level === null || level === '') return null
  const l = Number(level)
  if (!Number.isFinite(l)) return null
  if (l < 2 && (mergeTarget(call) || mergesOtherwise(call))) return `this Bot is at level ${l}: merging needs level 2. Put the ready merge on a card (or ask the person to raise the level in Bot settings).`
  if (l < 3 && call?.tool_name === 'Bash' && DEPLOY.test(String(call?.tool_input?.command ?? ''))) return `this Bot is at level ${l}: deploying or publishing needs level 3. Put it on a card (or ask the person to raise the level in Bot settings).`
  return null
}

/** The commit status context a Mac build sets for the CI check it stands in for. */
export const MAC_BUILD = 'mac-build/'

/** Why the merge must wait, or null: checks = [{ name, bucket }]. */
export function verdict(checks) {
  const bad = checks.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel')
  if (bad.length) return `checks failed: ${bad.map((c) => c.name).join(', ')}. Fix them first; never merge red.`
  const onMac = new Set(checks.filter((c) => c.bucket === 'pass' && c.name.startsWith(MAC_BUILD)).map((c) => c.name.slice(MAC_BUILD.length)))
  const wait = checks.filter((c) => c.bucket === 'pending' && !onMac.has(c.name))
  if (wait.length) return `checks still run: ${wait.map((c) => c.name).join(', ')}. Wait with \`gh pr checks <n> --watch --interval 60\`, then merge.`
  return null
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  let call = {}
  try { call = JSON.parse(fs.readFileSync(0, 'utf8') || '{}') } catch { process.exit(0) }
  const lv = levelBlock(call, process.env.TASKDESK_BOT_LEVEL)
  if (lv) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): ${lv}\n`)
    process.exit(2)
  }
  const cancel = cancelBlock(call) || watchBlock(call)
  if (cancel) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): ${cancel}\n`)
    process.exit(2)
  }
  const t = mergeIn(call)
  if (!t) process.exit(0)
  const repo = repoOf(t)
  const lr = spawnSync('gh', ['label', 'list', ...(repo ? ['--repo', repo] : []), '--search', 'queue', '--json', 'name', '--limit', '50'], { cwd: t.dir, encoding: 'utf8', timeout: 10_000 })
  let labels = []
  try { labels = (JSON.parse(lr.stdout || '[]') || []).map((l) => l.name) } catch {}
  let pr = null
  if (labels.includes('queue')) {
    const opt = { cwd: t.dir, encoding: 'utf8', timeout: 10_000 }
    const rr = repo ? ['--repo', repo] : []
    try {
      const p = JSON.parse(spawnSync('gh', ['pr', 'view', ...(t.target ? [t.target] : []), ...rr, '--json', 'baseRefName,headRefName,isCrossRepository'], opt).stdout)
      const r = JSON.parse(spawnSync('gh', ['repo', 'view', ...(repo ? [repo] : []), '--json', 'defaultBranchRef'], opt).stdout)
      pr = { base: p.baseRefName, head: p.headRefName, fork: p.isCrossRepository, trunk: r.defaultBranchRef?.name }
    } catch {}
  }
  const queued = queueBlock(t, labels, pr, String(call.tool_input?.command ?? ''))
  if (queued) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): ${queued}\n`)
    process.exit(2)
  }
  const args = ['pr', 'checks', ...(t.target ? [t.target] : []), ...(t.repo ? ['--repo', t.repo] : []), '--json', 'name,bucket']
  const ask = (extra) => {
    const r = spawnSync('gh', [...args, ...extra], { cwd: t.dir, encoding: 'utf8', timeout: 25_000 })
    try { const v = JSON.parse(r.stdout || '[]'); return Array.isArray(v) ? v : [] } catch { return null }
  }
  // The required checks when the branch has any (only the core blocks; the slow ones run after the merge),
  // else every check.
  const required = ask(['--required'])
  let checks = required && required.length ? required : ask([])
  if (!checks) process.exit(0)
  const why = Array.isArray(checks) ? verdict(checks) : null
  if (why) {
    process.stderr.write(`Blocked by taskdesk (merge-needs-green): PR ${t.target || '(current branch)'}: ${why}\n`)
    process.exit(2)
  }
  process.exit(0)
}
