// The merge queue's pure parts (scripts/merge-queue/merge-queue.mjs): which checks decide a PR, how a trunk CI run is
// judged, and the queue's order. Nothing here calls GitHub.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkState, runVerdict, trunkHealthOf, jobsReader, order, forkWait, reviewedHead, canUpdate, headSources, CORE_CHECKS, TRUNK_JOBS } from './merge-queue/merge-queue.mjs'

const run = (name, status = 'COMPLETED', conclusion = 'SUCCESS', startedAt = '2026-12-10T10:00:00Z') =>
  ({ __typename: 'CheckRun', name, status, conclusion, startedAt })
const core = (over = {}) => CORE_CHECKS.map((n) => over[n] ?? run(n))

test('a PR is green only when every core check is there and green', () => {
  assert.deepEqual(checkState(core()), { state: 'green', failed: [] })
  assert.equal(checkState(core().slice(1)).state, 'pending') // one missing
  assert.equal(checkState(core({ 'Secret scan': run('Secret scan', 'IN_PROGRESS', null) })).state, 'pending')
  assert.deepEqual(checkState(core({ 'Server mode (Linux)': run('Server mode (Linux)', 'COMPLETED', 'FAILURE') })), { state: 'red', failed: ['Server mode (Linux)'] })
  assert.equal(checkState(core({ 'Private data scan': run('Private data scan', 'COMPLETED', 'CANCELLED') })).state, 'red')
  assert.equal(checkState(core({ 'Typecheck, test, build': run('Typecheck, test, build', 'COMPLETED', 'SKIPPED') })).state, 'red')
  assert.equal(checkState([]).state, 'pending')
})

test('other checks never block a PR', () => {
  const others = [run('Build and screenshots', 'COMPLETED', 'FAILURE'), run('Desktop app (Windows)', 'IN_PROGRESS', null),
    run('Design audit', 'COMPLETED', 'FAILURE'), run('Taskdesk network (Go)', 'QUEUED', null), { __typename: 'StatusContext', context: 'x', state: 'FAILURE' }]
  assert.equal(checkState([...core(), ...others]).state, 'green')
})

test('several runs of one check count by the newest', () => {
  const old = run('Private data scan', 'COMPLETED', 'CANCELLED', '2026-12-10T09:00:00Z')
  const now = run('Private data scan', 'COMPLETED', 'SUCCESS', '2026-12-10T09:05:00Z')
  assert.equal(checkState([...core().slice(0, 3), now, old]).state, 'green')
  assert.equal(checkState([...core().slice(0, 3), old, { ...now, status: 'IN_PROGRESS', conclusion: null }]).state, 'pending')
})

const job = (name, status = 'completed', conclusion = 'success') => ({ name, status, conclusion })
const coreJobs = (over = {}) => TRUNK_JOBS.map((n) => over[n] ?? job(n))

test('a trunk CI run is judged by its core jobs only', () => {
  assert.equal(runVerdict([...coreJobs(), job('Desktop app (Windows)', 'completed', 'failure'), job('Desktop app (Linux)', 'in_progress', null)]).state, 'green')
  assert.deepEqual(runVerdict(coreJobs({ 'Secret scan': job('Secret scan', 'completed', 'failure') })), { state: 'red', failed: ['Secret scan'] })
  assert.equal(runVerdict(coreJobs({ 'Server mode (Linux)': job('Server mode (Linux)', 'completed', 'timed_out') })).state, 'red')
  assert.equal(runVerdict(coreJobs({ 'Typecheck, test, build': job('Typecheck, test, build', 'in_progress', null) })).state, 'running')
  assert.equal(runVerdict(coreJobs({ 'Typecheck, test, build': job('Typecheck, test, build', 'completed', 'cancelled') })).state, 'none')
  assert.equal(runVerdict(coreJobs().slice(1)).state, 'none')
  // a red core job decides even while another still runs
  assert.equal(runVerdict(coreJobs({ 'Secret scan': job('Secret scan', 'completed', 'failure'), 'Server mode (Linux)': job('Server mode (Linux)', 'in_progress', null) })).state, 'red')
})

test('trunk health: the newest run whose core jobs decided', () => {
  const r = (id, attempt = 1, status = 'completed') => ({ id, head_sha: `sha${id}`, html_url: `u${id}`, run_attempt: attempt, status })
  const jobs = { 3: coreJobs({ 'Secret scan': job('Secret scan', 'in_progress', null) }), 2: coreJobs(), 1: coreJobs({ 'Secret scan': job('Secret scan', 'completed', 'failure') }) }
  assert.equal(trunkHealthOf([r(3, 1, 'in_progress'), r(2), r(1)], (x) => jobs[x.id]).id, 2) // a run in progress is skipped
  assert.equal(trunkHealthOf([r(3, 1, 'in_progress'), r(2), r(1)], (x) => jobs[x.id]).state, 'green')
  const red = trunkHealthOf([r(1)], (x) => jobs[x.id])
  assert.deepEqual([red.state, red.failed, red.done], ['red', ['Secret scan'], true])
  // core jobs green while the desktop jobs still run: green before the run has finished
  assert.equal(trunkHealthOf([r(2, 1, 'in_progress')], () => [...coreJobs(), job('Desktop app (Windows)', 'in_progress', null)]).state, 'green')
  assert.equal(trunkHealthOf([r(3, 2, 'in_progress'), r(2)], (x) => jobs[x.id]).state, 'rerunning')
  assert.equal(trunkHealthOf([r(4), r(2)], (x) => (x.id === 4 ? coreJobs({ 'Secret scan': job('Secret scan', 'completed', 'cancelled') }) : jobs[x.id])).id, 2)
  assert.equal(trunkHealthOf([], () => []).state, 'unknown')
})

test('a queued re-run (not started yet) counts over an older cancelled one', () => {
  const cancelled = run('Private data scan', 'COMPLETED', 'CANCELLED', '2026-12-10T09:00:00Z')
  const queued = { ...run('Private data scan', 'QUEUED', null), startedAt: null }
  assert.equal(checkState([...core().slice(0, 3), cancelled, queued]).state, 'pending')
  assert.equal(checkState([...core().slice(0, 3), queued, cancelled]).state, 'pending')
})

test('order: hotfixes first, then by the time the label was added', () => {
  const prs = [
    { number: 1, hotfix: false, queuedAt: '2026-12-10T10:00:00Z' },
    { number: 2, hotfix: true, queuedAt: '2026-12-10T11:00:00Z' },
    { number: 3, hotfix: false, queuedAt: '2026-12-10T09:00:00Z' },
    { number: 4, hotfix: true, queuedAt: '2026-12-10T10:30:00Z' },
    { number: 5, hotfix: false, queuedAt: null },
  ]
  assert.deepEqual(order(prs).map((p) => p.number), [4, 2, 5, 3, 1])
})

test('jobs of a run are read again while a core job runs, kept once it decided (a queued run keeps its updated_at)', () => {
  const running = coreJobs({ 'Typecheck, test, build': job('Typecheck, test, build', 'in_progress', null) })
  const answers = [running, coreJobs(), running]
  let calls = 0
  const read = jobsReader(new Map(), () => answers[calls++])
  const run = { id: 7, run_attempt: 1, status: 'queued', updated_at: 'same' }
  assert.equal(runVerdict(read(run)).state, 'running')
  assert.equal(runVerdict(read(run)).state, 'green')
  assert.equal(runVerdict(read(run)).state, 'green') // kept: no third fetch
  assert.equal(calls, 2)
  assert.equal(trunkHealthOf([run], read).state, 'green')
})

const forkPr = (over = {}) => ({ fork: true, sha: 'h2', head: 'fix-x', review: 'APPROVED', approvedAt: ['h2'], canModify: true, ...over })

test('a PR from a fork goes in only when its newest commit was approved', () => {
  assert.equal(forkWait(forkPr()), null)
  assert.match(forkWait(forkPr({ review: 'REVIEW_REQUIRED', approvedAt: [] })), /approving review/)
  assert.match(forkWait(forkPr({ review: null })), /approving review/)
  // approved, then the author pushed again: the new commit was not reviewed
  assert.match(forkWait(forkPr({ approvedAt: ['h1'] })), /newest commit/)
  // a PR from this repository keeps the old rules
  assert.equal(forkWait({ fork: false, review: null, approvedAt: [] }), null)
})

test("the queue's own update of an approved fork counts as reviewed, a commit that only looks like one does not", () => {
  const pr = forkPr({ sha: 'm1', approvedAt: ['h1'] })
  assert.equal(reviewedHead(pr, { sha: 'm1', from: 'h1' }), true)
  assert.equal(forkWait(pr, { sha: 'm1', from: 'h1' }), null)
  assert.equal(reviewedHead(pr, { sha: 'm0', from: 'h1' }), false) // the author pushed on top of the queue's commit
  assert.equal(reviewedHead(pr, { sha: 'm1', from: 'h0' }), false) // the queue merged into a commit nobody approved
  assert.equal(reviewedHead(pr, undefined), false) // no record: a "Merge master into … (merge queue)" message proves nothing
  assert.equal(reviewedHead(forkPr({ approvedAt: [null, 'h2'] })), true)
})

test('the queue pushes to a fork only when the author allows edits by maintainers', () => {
  assert.equal(canUpdate(forkPr()), true)
  assert.equal(canUpdate(forkPr({ canModify: false })), false)
  assert.equal(canUpdate({ fork: false, canModify: false }), true)
})

test('the PR head comes from the pull ref, else from its branch in the repository it lives in', () => {
  assert.deepEqual(headSources({ number: 7, head: 'fix-x', headRepo: 'someone/fork' }, 'org/repo'), [
    { remote: 'origin', ref: 'refs/pull/7/head' },
    { remote: 'https://github.com/someone/fork.git', ref: 'refs/heads/fix-x' },
  ])
  assert.equal(headSources({ number: 7, head: 'fix-x' }, 'org/repo')[1].remote, 'https://github.com/org/repo.git')
})
