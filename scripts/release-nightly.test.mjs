// The nightly beta and the stable pick (scripts/release-lib.mjs; docs/RELEASING.md "When to promote").
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  betaDownloadNotes, nightlyCi, nightlyHour, nightlyPaused, pickNightly, pickStableBeta, retagAfterStable, reviewOutcome, statusText, userVisible,
} from './release-lib.mjs'

const app = ['server/runner.ts', 'docs/RELEASING.md']
const quiet = ['docs/RELEASING.md', 'CHANGELOG.md', '.github/workflows/ci.yml', 'server/runner.test.ts', 'kit/test/x.test.mjs', 'web/view.cases.json', 'scripts/release-lib.mjs']

test('user-visible changes: anything but docs, CI, tests and the release scripts', () => {
  assert.equal(userVisible(quiet), false)
  assert.equal(userVisible(app), true)
  assert.equal(userVisible(['ios/Taskdesk/Dock.swift']), true)
  assert.equal(userVisible(['scripts/update-channel.sh']), true)
  assert.equal(userVisible([]), false)
  // Markdown that ships and is read at run time counts; only docs/ and top-level Markdown are quiet.
  assert.equal(userVisible(['kit/profiles/team/CLAUDE.md']), true)
  assert.equal(userVisible(['kit/retro/NIGHTLY.md']), true)
  assert.equal(userVisible(['skills/ui-walkthrough/SKILL.md']), true)
  assert.equal(userVisible(['README.md', 'CHANGELOG.md', 'docs/cards.md']), false)
})

test('nightly: the newest commit with its own complete desktop build and green checks', () => {
  const r = pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'green' }], filesSince: () => app })
  assert.equal(r.pick.sha, 'a'.repeat(40))
  assert.deepEqual(r.passed, [])
})

test('nightly: a newest commit whose desktop build runs, failed or was never made falls back to an older one', () => {
  const commits = [
    { sha: 'c'.repeat(40), desktop: 'running' },
    { sha: 'b'.repeat(40), desktop: 'failed' },
    { sha: 'd'.repeat(40), desktop: 'none' },
    { sha: 'a'.repeat(40), desktop: 'complete', ci: 'green-pr' },
  ]
  const seen = []
  const r = pickNightly({ commits, filesSince: (sha) => { seen.push(sha); return app } })
  assert.equal(r.pick.sha, 'a'.repeat(40))
  assert.deepEqual(r.passed.map((p) => p.desktop), ['running', 'failed', 'none'])
  assert.deepEqual(seen, ['a'.repeat(40)])
})

test('nightly: skips (never fails) when nothing qualifies', () => {
  assert.match(pickNightly({ commits: [] }).skip, /no new commit/)
  assert.match(pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'green' }], regressions: [{ number: 12 }] }).skip, /regression.*#12/)
  assert.match(pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'red' }], filesSince: () => app }).skip, /checks of aaaaaaaa.*red/)
  assert.match(pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'pending' }], filesSince: () => app }).skip, /pending/)
  assert.match(pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'green' }], filesSince: () => quiet }).skip, /no user-visible change/)
  assert.match(pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'running' }, { sha: 'b'.repeat(40), desktop: 'incomplete' }] }).skip, /no commit.*complete desktop build.*running, incomplete/)
  // The tag check (no release token and other workflow files than master's) ends the night with its reason.
  assert.match(pickNightly({ commits: [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'green' }], filesSince: () => app, tagOk: () => 'no RELEASE_TOKEN' }).skip, /no RELEASE_TOKEN/)
})

test('nightly: a beta made less than 20 h ago means no second one (a late or doubled scheduled run)', () => {
  const commits = [{ sha: 'a'.repeat(40), desktop: 'complete', ci: 'green' }]
  assert.match(pickNightly({ commits, filesSince: () => app, lastBetaHours: 3 }).skip, /only 3 h old/)
  assert.equal(pickNightly({ commits, filesSince: () => app, lastBetaHours: 20 }).pick.sha, 'a'.repeat(40))
  assert.equal(pickNightly({ commits, filesSince: () => app, lastBetaHours: null }).pick.sha, 'a'.repeat(40))
})

test('nightly: NIGHTLY_BETA pauses with off, false or 0 in any case', () => {
  for (const v of ['off', 'OFF', ' Off ', 'false', 'False', '0', 'no']) assert.equal(nightlyPaused(v), true, v)
  for (const v of ['', undefined, null, 'on', 'true', '1']) assert.equal(nightlyPaused(v), false, String(v))
})

test("nightly: master's own checks still running are pending, even when the pull request's passed", () => {
  const names = ['Typecheck, test, build', 'Server mode (Linux)', 'Private data scan']
  const done = names.map((name) => ({ name, status: 'completed', conclusion: 'success' }))
  const running = [{ ...done[0], status: 'in_progress', conclusion: null }, ...done.slice(1)]
  assert.equal(nightlyCi(running, done), 'pending')
  assert.equal(nightlyCi(done, null), 'green')
  // master's run cancelled by the next merge (completed, not success): the pull request's checks count.
  const cancelled = names.map((name) => ({ name, status: 'completed', conclusion: 'cancelled' }))
  assert.equal(nightlyCi(cancelled, done), 'green-pr')
})

test('nightly: only the run that is 04:xx in Berlin goes on, summer and winter', () => {
  // Winter (CET, +0100): 03:17 UTC is 04:17.
  assert.equal(nightlyHour('17 3 * * *', '+0100'), true)
  assert.equal(nightlyHour('17 2 * * *', '+0100'), false)
  // Summer (CEST, +0200): 02:17 UTC is 04:17.
  assert.equal(nightlyHour('17 2 * * *', '+0200'), true)
  assert.equal(nightlyHour('17 3 * * *', '+0200'), false)
  assert.equal(nightlyHour('', '+0100'), false)
  assert.equal(nightlyHour('0 3 * * *', 'CET'), false)
})

test('stable: the newest beta at least 72 h old, none while a regression is open', () => {
  const now = Date.parse('2026-12-14T09:30:00Z')
  const betas = [ // newest first: nightly betas
    { tag: 'v0.3.3-beta.4', version: '0.3.3', date: '2026-12-14T03:00:00Z' },
    { tag: 'v0.3.3-beta.3', version: '0.3.3', date: '2026-12-12T03:00:00Z' },
    { tag: 'v0.3.3-beta.2', version: '0.3.3', date: '2026-12-11T03:00:00Z' },
    { tag: 'v0.3.3-beta.1', version: '0.3.3', date: '2026-12-10T03:00:00Z' },
  ]
  const stable = { tag: 'v0.3.2', version: '0.3.2' }
  assert.equal(pickStableBeta({ betas, stable, now }).beta.tag, 'v0.3.3-beta.2')
  // Any open regression blocks, also one opened before every beta and labelled later.
  assert.match(pickStableBeta({ betas, stable, now, regressions: [{ number: 5, createdAt: '2026-12-11T20:00:00Z' }] }).reason, /regression.*#5/)
  assert.match(pickStableBeta({ betas, stable, now, regressions: [{ number: 6, createdAt: '2026-11-01T00:00:00Z' }] }).reason, /#6/)
  assert.match(pickStableBeta({ betas: betas.slice(0, 2), stable, now }).reason, /72 h old/)
  assert.match(pickStableBeta({ betas, stable: { tag: 'v0.3.3', version: '0.3.3' }, now }).reason, /no beta newer/i)
  assert.equal(pickStableBeta({ betas, now }).beta.tag, 'v0.3.3-beta.2')
})

test("TestFlight: another build in Apple's review is a warning, not a failure", () => {
  assert.equal(reviewOutcome(409, '{"errors":[{"code":"STATE_ERROR.ANOTHER_BUILD_IN_REVIEW"}]}'), 'waiting')
  assert.equal(reviewOutcome(422, '{"errors":[{"code":"ENTITY_UNPROCESSABLE.ANOTHER_BUILD_IN_REVIEW"}]}'), 'waiting')
  assert.equal(reviewOutcome(422, '{"errors":[{"code":"ENTITY_UNPROCESSABLE.INVALID_QC_STATE"}]}'), 'done')
  assert.equal(reviewOutcome(500, 'ANOTHER_BUILD_IN_REVIEW'), 'error')
})

test('beta notes name the Beta and Stable downloads and the edge switch', () => {
  const t = betaDownloadNotes('owner/repo')
  assert.match(t, /Beta \(this build\).*releases\/tag\/desktop-beta/)
  assert.match(t, /Stable: https:\/\/taskdesk\.dev\/download\.html/)
  assert.match(t, /Settings › Care › Channel/)
})

test('the status text names the stable candidate, or why there is none', () => {
  const base = { edge: null, beta: null, stable: null, edgeToBeta: [], betaToStable: [] }
  assert.match(statusText({ ...base, stableCandidate: { tag: 'v0.3.3-beta.2', hours: 78 } }), /stable candidate: v0\.3\.3-beta\.2 \(78 h on beta\)/)
  assert.match(statusText({ ...base, stableCandidate: { tag: null, reason: 'No beta is 72 h old yet.' } }), /stable candidate: none \(No beta is 72 h old yet\.\)/)
  // After a stable the version bump pull request still open: the status says so, with the pull request.
  const reason = 'package.json is 0.3.2, which is already released as the stable v0.3.2: merge the version bump first.'
  assert.match(statusText({ ...base, versionBump: { version: '0.3.2', stable: 'v0.3.2', reason, pr: { number: 1012, url: 'https://github.com/o/r/pull/1012' } } }), /version bump missing: package\.json is 0\.3\.2.*Open pull request: #1012/)
  assert.match(statusText({ ...base, versionBump: { version: '0.3.2', stable: 'v0.3.2', reason, pr: null } }), /version bump missing: .*No pull request is open for it yet\./)
  assert.doesNotMatch(statusText(base), /version bump/)
})

test('after a stable from an older beta, the newest beta is tagged again as the next minor only when its commit carries that version', () => {
  const betas = [
    { tag: 'v0.4.0-beta.7', version: '0.4.0', beta: 7, sha: 'c'.repeat(40) },
    { tag: 'v0.4.0-beta.4', version: '0.4.0', beta: 4, sha: 'a'.repeat(40) },
  ]
  const names = ['v0.3.2', 'v0.4.0-beta.4', 'v0.4.0-beta.7']
  // The newest beta's commit says 0.4.0 (as every beta of 0.4.0 does): no tag of 0.5.0 on it, the reason instead.
  const blocked = retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names, versionAt: () => '0.4.0' })
  assert.equal(blocked.tag, undefined)
  assert.equal(blocked.from, 'v0.4.0-beta.7')
  assert.match(blocked.blocked, /carries version 0\.4\.0, not 0\.5\.0.*beta installs get the stable 0\.4\.0/)
  assert.ok(retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names }).blocked, 'an unknown version never gets a tag')
  // Its commit says 0.5.0: tagged again as 0.5.0-beta.1.
  assert.deepEqual(retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names, versionAt: () => '0.5.0' }), { tag: 'v0.5.0-beta.1', sha: 'c'.repeat(40), from: 'v0.4.0-beta.7' })
  assert.equal(retagAfterStable({ betas, version: '0.4.0', sha: 'a'.repeat(40), names: [...names, 'v0.5.0-beta.1'], versionAt: () => '0.5.0' }).tag, 'v0.5.0-beta.2')
  assert.equal(retagAfterStable({ betas, version: '0.4.0', sha: 'c'.repeat(40), names }), null)
  // A newer version's beta sorts after the stable already: nothing to do.
  assert.equal(retagAfterStable({ betas: [{ tag: 'v0.5.0-beta.1', version: '0.5.0', beta: 1, sha: 'd'.repeat(40) }, ...betas], version: '0.4.0', sha: 'a'.repeat(40), names }), null)
})
