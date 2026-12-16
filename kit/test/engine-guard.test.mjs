// kit/hooks/engine-guard.mjs: the hook Codex runs before a tool call (server/codexhooks.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { guard } from '../hooks/engine-guard.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const script = path.join(here, '..', 'hooks', 'engine-guard.mjs')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-engine-guard-'))
const deny = path.join(tmp, 'deny.sh')
fs.writeFileSync(deny, '#!/bin/bash\ngrep -q "rm -rf" && { echo "no rm -rf here" >&2; exit 2; }\nexit 0\n', { mode: 0o755 })
const hooks = [{ matcher: 'Bash', command: deny, timeoutMs: 10_000, source: 'test' }]

test('a Bot below level 2 may not merge, below 3 may not deploy; without a level nothing is refused for it', async () => {
  const merge = { tool_name: 'Bash', tool_input: { command: 'gh pr merge 12 --squash' }, cwd: tmp }
  assert.match(await guard(merge, { level: '1', hooks: [] }), /level 1: merging needs level 2/)
  assert.equal(await guard(merge, { level: '', hooks: [] }), null)
  const deploy = { tool_name: 'Bash', tool_input: { command: 'npx wrangler deploy' }, cwd: tmp }
  assert.match(await guard(deploy, { level: '2', hooks: [] }) ?? '', /level 2/)
})

test('the matching PreToolUse hooks run: a refusal comes back with its reason, other tools and calls pass', async () => {
  assert.equal(await guard({ tool_name: 'Bash', tool_input: { command: 'rm -rf build' }, cwd: tmp }, { hooks }), 'no rm -rf here')
  assert.equal(await guard({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: tmp }, { hooks }), null)
  assert.equal(await guard({ tool_name: 'Edit', tool_input: { file_path: 'rm -rf' }, cwd: tmp }, { hooks }), null)
  // A settings file that lists engine-guard itself never makes it run in a loop.
  assert.equal(await guard({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: tmp }, { hooks: [{ command: `node ${script}`, timeoutMs: 5000, source: 'x' }] }), null)
})

test('a hook on Edit|Write runs for each file of a Codex apply_patch, as the Edit or Write it stands for', async () => {
  const noEnv = path.join(tmp, 'no-env.sh')
  fs.writeFileSync(noEnv, '#!/bin/bash\ninput=$(cat)\necho "$input" | grep -q \'"file_path":"[^"]*secret.env"\' && { echo "secret.env stays as it is" >&2; exit 2; }\nexit 0\n', { mode: 0o755 })
  const edits = [{ matcher: 'Edit|Write', command: noEnv, timeoutMs: 10_000, source: 'test' }]
  const patch = (...lines) => ({ tool_name: 'apply_patch', tool_input: { command: ['*** Begin Patch', ...lines, '*** End Patch'].join('\n') }, cwd: tmp })
  assert.equal(await guard(patch('*** Update File: config/secret.env', '@@', '-A=1', '+A=2'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Add File: config/secret.env', '+A=1'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '-x', '+y', '*** Delete File: config/secret.env'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '-x', '+y'), { hooks: edits }), null)
  // Codex trims spaces before a header (outside an update), so an indented header is still a file of the patch.
  assert.equal(await guard(patch('  *** Update File: config/secret.env', '@@', '-A=1', '+A=2'), { hooks: edits }), 'secret.env stays as it is')
  assert.equal(await guard(patch('*** Delete File: src/a.ts', '  *** Update File: config/secret.env', '@@', '-A=1', '+A=2'), { hooks: edits }), 'secret.env stays as it is')
  // Inside an update a line that starts with a space is kept text, not a header.
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '   *** Update File: config/secret.env', '-x', '+y'), { hooks: edits }), null)
  // A hook that reads the new text (a secret scan) gets what the patch writes, as it does for Edit and Write.
  const scan = path.join(tmp, 'scan.sh')
  fs.writeFileSync(scan, '#!/bin/bash\ngrep -q "AKIA1234" && { echo "a key in the new text" >&2; exit 2; }\nexit 0\n', { mode: 0o755 })
  const scanning = [{ matcher: 'Edit|Write', command: scan, timeoutMs: 10_000, source: 'test' }]
  assert.equal(await guard(patch('*** Add File: src/k.ts', '+const k = "AKIA1234"'), { hooks: scanning }), 'a key in the new text')
  assert.equal(await guard(patch('*** Update File: src/k.ts', '@@', ' const a = 1', '-const k = 0', '+const k = "AKIA1234"'), { hooks: scanning }), 'a key in the new text')
  // A hook that matches apply_patch itself runs once, for the whole patch.
  assert.equal(await guard(patch('*** Update File: src/a.ts', '@@', '-x', '+y'), { hooks: [{ matcher: 'apply_patch', command: deny, timeoutMs: 10_000, source: 'test' }] }), null)
})

test('a connector call through connectors.call_tool is checked as that tool too', async () => {
  const via = (tool, args) => ({ tool_name: 'mcp__connectors__call_tool', tool_input: { server: 'github', tool, arguments: args }, cwd: tmp })
  const merge = via('merge_pull_request', { owner: 'o', repo: 'r', pullNumber: 3 })
  assert.match((await guard(merge, { level: '1', hooks: [] })) ?? '', /level 1: merging needs level 2/)
  assert.equal(await guard(merge, { level: '2', hooks: [] }), null)
  // A hook for the target's name sees the target's own input.
  const hook = { matcher: 'mcp__github__create_issue', command: `grep -q '"tool_input":{"title":"secret"}' && { echo "no secrets" >&2; exit 2; }; exit 0`, timeoutMs: 10_000, source: 'test' }
  assert.equal(await guard(via('create_issue', { title: 'secret' }), { hooks: [hook] }), 'no secrets')
  assert.equal(await guard(via('create_issue', { title: 'ok' }), { hooks: [hook] }), null)
  assert.equal(await guard(via('list_issues', { title: 'secret' }), { hooks: [hook] }), null)
  // Without a tool it only lists the connector's tools.
  assert.equal(await guard({ tool_name: 'mcp__connectors__call_tool', tool_input: { server: 'github' }, cwd: tmp }, { level: '1', hooks: [hook] }), null)
})

test('as a hook: exit 2 with the reason on stderr, exit 0 otherwise and on input that is not JSON', () => {
  const run = (input, args = []) => spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', env: { ...process.env, HOME: tmp } })
  const r = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 3' }, cwd: tmp }), ['--level', '0'])
  assert.equal(r.status, 2)
  assert.match(r.stderr, /merging needs level 2/)
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: tmp }), ['--level', '0']).status, 0)
  assert.equal(run('not json').status, 0)
  // The person's own settings: a PreToolUse hook in ~/.claude/settings.json refuses through engine-guard too.
  fs.mkdirSync(path.join(tmp, '.claude'), { recursive: true })
  fs.writeFileSync(path.join(tmp, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: deny }] }] } }))
  const h = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'rm -rf /x' }, cwd: tmp }))
  assert.equal(h.status, 2)
  assert.match(h.stderr, /no rm -rf here/)
})
