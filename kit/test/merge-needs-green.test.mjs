// merge-needs-green (hooks/merge-needs-green.mjs): which calls are merges, and when the checks block them.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeTarget, verdict, levelBlock, cancelBlock, queueBlock, repoOf, watchBlock } from '../hooks/merge-needs-green.mjs'

const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } })

test('gh pr merge is found with its target and repo', () => {
  assert.deepEqual(mergeTarget(bash('gh pr merge 194 --squash --delete-branch')), { target: '194', repo: null })
  assert.deepEqual(mergeTarget(bash('cd x && gh pr merge --squash -R taskdeskdev/taskdesk 12')), { target: '12', repo: 'taskdeskdev/taskdesk' })
  assert.deepEqual(mergeTarget(bash('gh pr merge --squash')), { target: '', repo: null })
  assert.deepEqual(mergeTarget(bash('gh pr merge -t "a title" 7')), { target: '7', repo: null })
  assert.deepEqual(mergeTarget({ tool_name: 'mcp__github-acme__merge_pull_request', tool_input: { owner: 'o', repo: 'r', pullNumber: 5 } }), { target: '5', repo: 'o/r' })
})

test('other commands are not merges', () => {
  assert.equal(mergeTarget(bash('gh pr view 194')), null)
  assert.equal(mergeTarget(bash('echo "gh pr merge 1"')), null)
  assert.equal(mergeTarget(bash('git merge main')), null)
  assert.equal(mergeTarget({ tool_name: 'Read', tool_input: {} }), null)
})

test('failed or running checks block, green or none pass', () => {
  assert.match(verdict([{ name: 'test', bucket: 'fail' }, { name: 'scan', bucket: 'pass' }]), /failed: test/)
  assert.match(verdict([{ name: 'test', bucket: 'pending' }]), /still run: test/)
  assert.match(verdict([{ name: 'x', bucket: 'cancel' }]), /failed/)
  assert.equal(verdict([{ name: 'test', bucket: 'pass' }, { name: 'lint', bucket: 'skipping' }]), null)
  assert.equal(verdict([]), null)
})

test('a passing Mac build stands in for its pending CI check, never for a failed one', () => {
  const ios = { name: 'Build and screenshots', bucket: 'pending' }
  const mac = { name: 'mac-build/Build and screenshots', bucket: 'pass' }
  assert.equal(verdict([ios, mac, { name: 'Typecheck', bucket: 'pass' }]), null)
  assert.match(verdict([ios, mac, { name: 'Typecheck', bucket: 'pending' }]), /still run: Typecheck/)
  assert.match(verdict([{ ...ios, bucket: 'fail' }, mac]), /failed: Build and screenshots/)
  assert.match(verdict([ios, { ...mac, bucket: 'pending' }]), /still run: Build and screenshots/)
  assert.match(verdict([ios, { name: 'mac-build/Other', bucket: 'pass' }]), /still run: Build and screenshots/)
})

test('levelBlock: a Bot below level 2 may not merge, below 3 may not deploy', () => {
  const bash = (command) => ({ tool_name: 'Bash', tool_input: { command } })
  assert.equal(levelBlock(bash('gh pr merge 5 --squash'), undefined), null)
  assert.equal(levelBlock(bash('gh pr merge 5 --squash'), ''), null)
  assert.match(levelBlock(bash('gh pr merge 5 --squash'), '1'), /level 2/)
  assert.match(levelBlock(bash("bash -c 'gh pr merge 123'"), '1'), /level 2/)
  assert.match(levelBlock(bash('sh -lc "gh pr merge 123 -R o/r"'), '1'), /level 2/)
  assert.match(levelBlock(bash("zsh -c 'gh pr merge 123'"), '1'), /level 2/)
  assert.deepEqual(mergeTarget(bash("bash -c 'gh pr merge 123 -R o/r'")), { target: '123', repo: 'o/r' })
  assert.match(levelBlock({ tool_name: 'mcp__github-x__merge_pull_request', tool_input: { owner: 'a', repo: 'b', pullNumber: 3 } }, '0'), /level 2/)
  assert.equal(levelBlock(bash('gh pr merge 5 --squash'), '2'), null)
  assert.match(levelBlock(bash('sudo -n systemd-run --unit=x bash -c "/opt/taskdesk-deploy/scripts/update-server.sh > /tmp/l"'), '2'), /level 3/)
  assert.match(levelBlock(bash('cd web && npx wrangler deploy'), '2'), /level 3/)
  assert.match(levelBlock(bash('vercel deploy --prod'), '1'), /level 3/)
  assert.match(levelBlock(bash('pnpm run deploy'), '2'), /level 3/)
  assert.equal(levelBlock(bash('pnpm deploy'), '3'), null)
  assert.equal(levelBlock(bash('git push origin my-branch'), '1'), null)
  assert.equal(levelBlock(bash('grep -n deploy docs/bots.md'), '1'), null)
  assert.equal(levelBlock(bash('vercel deploy'), '1'), null)
})

const PR = { base: 'master', head: 'fix-x', fork: false, trunk: 'master' }

test('a merge in a repository with a merge queue is refused: label it queue instead', () => {
  assert.match(queueBlock({ target: '12', repo: null }, ['bug', 'queue', 'queue:hotfix'], PR), /--add-label queue`.*merge-queue\.mjs wait 12/)
  assert.match(queueBlock({ target: 'https://github.com/o/r/pull/7', repo: null }, ['queue'], PR), /wait 7/)
  assert.match(queueBlock({ target: '', repo: null }, ['queue'], PR), /wait <n>/)
  assert.equal(queueBlock({ target: '12', repo: null }, ['queue:blocked', 'enqueue'], PR), null)
  assert.equal(queueBlock({ target: '12', repo: null }, [], PR), null)
  assert.equal(queueBlock({ target: '12', repo: null }, null, PR), null) // gh failed: never blocks on its own error
  // forks, stacked PRs, a back-merge, an unknown PR and an emergency may still merge by hand
  assert.equal(queueBlock({ target: '12' }, ['queue'], { ...PR, fork: true }), null)
  assert.equal(queueBlock({ target: '12' }, ['queue'], { ...PR, base: 'fix-y' }), null)
  assert.equal(queueBlock({ target: '12' }, ['queue'], { ...PR, head: 'master' }), null)
  assert.equal(queueBlock({ target: '12' }, ['queue'], null), null)
  assert.equal(queueBlock({ target: '12' }, ['queue'], PR, 'TASKDESK_EMERGENCY=1 gh pr merge 12 --squash  # queue service down, prod broken'), null)
  assert.match(queueBlock({ target: '12' }, ['queue'], PR, 'TASKDESK_EMERGENCY=1 gh pr merge 12 --squash'), /merge queue/)
  assert.equal(repoOf({ target: 'https://github.com/o/r/pull/7', repo: null }), 'o/r')
  assert.equal(repoOf({ target: '7', repo: 'a/b' }), 'a/b')
  assert.equal(repoOf({ target: '7', repo: null }), null)
  assert.deepEqual(mergeTarget(bash('GH_REPO=o/r gh pr merge 3 --squash')), { target: '3', repo: null })
})

test('watching runs or checks needs an interval of 60 s or more', () => {
  const slow = /--interval 60/
  assert.match(watchBlock(bash('gh run watch 123')), slow)
  assert.match(watchBlock(bash('gh run watch 123 --interval 10')), slow)
  assert.match(watchBlock(bash('gh run watch -i 30 123 --exit-status')), slow)
  assert.match(watchBlock(bash('cd x && gh pr checks 5 --watch')), slow)
  assert.match(watchBlock(bash('timeout 600 gh pr checks 5 --watch --required --interval 30 >/dev/null')), slow)
  assert.equal(watchBlock(bash('gh run watch 123 --interval 60')), null)
  assert.equal(watchBlock(bash('gh run watch --interval=120 123')), null)
  assert.equal(watchBlock(bash('gh pr checks 5 --watch -i 90')), null)
  assert.equal(watchBlock(bash('gh pr checks 5 --required')), null)
  assert.equal(watchBlock(bash('gh run list -w ci.yml; echo --watch')), null)
  assert.equal(watchBlock(bash('node scripts/merge-queue/merge-queue.mjs wait 5')), null)
  assert.equal(watchBlock({ tool_name: 'Read', tool_input: {} }), null)
})

test('cancelling a run is refused unless it is a named emergency', () => {
  const no = /no cancelling/
  assert.match(cancelBlock(bash('gh run cancel 123')), no)
  assert.match(cancelBlock(bash('cd x && gh run cancel 123 -R o/r')), no)
  assert.match(cancelBlock(bash('gh api -X POST repos/o/r/actions/runs/123/cancel')), no)
  assert.match(cancelBlock(bash('gh api --method POST /repos/o/r/actions/runs/$ID/force-cancel')), no)
  assert.match(cancelBlock(bash('curl -X POST -H "Authorization: token $T" https://api.github.com/repos/o/r/actions/runs/9/cancel')), no)
  assert.match(cancelBlock({ tool_name: 'mcp__github__cancel_workflow_run', tool_input: { owner: 'o', repo: 'r', run_id: 1 } }), no)
  assert.match(cancelBlock(bash('TASKDESK_EMERGENCY=1 gh run cancel 123')), no) // no reason given
  assert.match(cancelBlock(bash('echo hi; TASKDESK_EMERGENCY=1 gh run cancel 123  # broken deploy')), no) // not at the start
  assert.equal(cancelBlock(bash('TASKDESK_EMERGENCY=1 gh run cancel 123  # deploy ships a broken migration')), null)
  assert.equal(cancelBlock(bash('gh run list -w ci.yml')), null)
  assert.equal(cancelBlock(bash('gh run rerun 123 --failed')), null)
  assert.equal(cancelBlock(bash('grep -n "gh run cancel" docs/x.md')), null)
  assert.equal(cancelBlock(bash('gh api repos/o/r/actions/runs/123')), null)
  assert.match(cancelBlock(bash('gh run list --json databaseId -q .[].databaseId | xargs -n1 gh run cancel')), no)
  assert.match(cancelBlock(bash('bash -c "gh run cancel 5"')), no)
  assert.match(cancelBlock(bash('TASKDESK_EMERGENCY=1 gh run cancel 5 -R o/r#x')), no) // a # inside a word is no reason
  assert.match(cancelBlock({ tool_name: 'mcp__github__actions_run_trigger', tool_input: { method: 'cancel_workflow_run', run_id: 1 } }), no)
  assert.equal(cancelBlock({ tool_name: 'mcp__github__actions_run_trigger', tool_input: { method: 'rerun_workflow_run', run_id: 1 } }), null)
  assert.equal(cancelBlock({ tool_name: 'Read', tool_input: {} }), null)
})
