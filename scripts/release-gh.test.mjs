// The glue of the nightly beta (scripts/release-gh.mjs planNightly) against a fake `gh`: answers come from a fixture of
// API paths (already in the shape the --jq filters give), so the skip paths run end to end without GitHub.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'fake-gh-'))
const fixture = join(dir, 'fixture.json')
// The fake gh: the last argument is the API path; an array answers as JSON lines (what --jq gives), else one JSON value.
writeFileSync(join(dir, 'gh'), `#!/usr/bin/env node
const f = JSON.parse(require('fs').readFileSync(process.env.FAKE_GH_FIXTURE, 'utf8'))
const path = process.argv[process.argv.length - 1]
if (!(path in f)) { process.stderr.write('gh: Not Found (HTTP 404) ' + path); process.exit(1) }
const v = f[path]
process.stdout.write(Array.isArray(v) ? v.map((x) => JSON.stringify(x)).join('\\n') + '\\n' : JSON.stringify(v))
`)
chmodSync(join(dir, 'gh'), 0o755)
process.env.PATH = `${dir}:${process.env.PATH}`
process.env.FAKE_GH_FIXTURE = fixture
process.env.GITHUB_REPOSITORY = 'acme/app'
process.env.RELEASE_BRANCH = 'master'
const { planBeta, planNightly, planStable } = await import('./release-gh.mjs')
test.after(() => rmSync(dir, { recursive: true, force: true }))

const R = 'repos/acme/app'
const sha = (c) => c.repeat(40)
const hoursAgo = (h) => new Date(Date.now() - h * 36e5).toISOString()
/** A repository with a beta on A, a newer commit B and the iPhone build of the beta on A. */
function repo({ beta = true, betaHours = 30, regressions = [], desktopRuns = [{ status: 'in_progress', conclusion: null }] } = {}) {
  const refs = [
    { ref: 'refs/tags/v0.3.2', sha: sha('a'), type: 'commit' },
    { ref: 'refs/tags/ios-b2100', sha: sha('a'), type: 'commit' },
    ...(beta ? [{ ref: 'refs/tags/v0.3.3-beta.1', sha: sha('a'), type: 'commit' }] : []),
  ]
  const f = {
    [`${R}/git/matching-refs/tags/?per_page=100`]: refs,
    [`${R}/commits/master`]: [{ sha: sha('b'), date: hoursAgo(1), subject: 'B' }],
    [`${R}/commits?sha=master&per_page=100`]: [{ sha: sha('b'), date: hoursAgo(1), subject: 'B' }, { sha: sha('a'), date: hoursAgo(40), subject: 'A' }],
    [`${R}/issues?labels=regression&state=open&per_page=100`]: regressions,
    [`${R}/releases/tags/v0.3.3-beta.1`]: { published_at: hoursAgo(betaHours), assets: [] },
    [`${R}/actions/workflows/desktop-release.yml/runs?head_sha=${sha('b')}&per_page=5`]: desktopRuns,
  }
  writeFileSync(fixture, JSON.stringify(f))
}

test('a night with a beta less than 20 h old makes none and leaves phones alone', async () => {
  repo({ betaHours: 5 })
  const p = await planNightly()
  assert.match(p.skip, /only 5 h old/)
  assert.equal(p.ios, undefined)
  assert.equal(p.since, 'v0.3.3-beta.1')
})

test('an open regression skips the night', async () => {
  repo({ regressions: [{ number: 7, title: 'x', url: '', createdAt: hoursAgo(2) }] })
  assert.match((await planNightly()).skip, /regression.*#7/)
})

test('the newest commit\'s desktop build still runs and nothing older is new: skip, with the reason', async () => {
  repo()
  const p = await planNightly()
  assert.match(p.skip, /no commit since the last beta has a complete desktop build.*running/)
})

test('with no beta tag yet a skipped night submits nothing (never the stable\'s iPhone build)', async () => {
  repo({ beta: false })
  const p = await planNightly()
  assert.ok(p.skip)
  assert.equal(p.ios, undefined)
})

// A commit's files as the contents API gives them.
const file = (text) => ({ content: Buffer.from(text).toString('base64') })
const pkg = (version) => file(JSON.stringify({ name: 'taskdesk', version }))
const yml = (version) => file(`settings:\n  base:\n    MARKETING_VERSION: "${version}"\n`)
const green = [
  { name: 'Typecheck, test, build', status: 'completed', conclusion: 'success', started_at: hoursAgo(2) },
  { name: 'Server mode (Linux)', status: 'completed', conclusion: 'success', started_at: hoursAgo(2) },
  { name: 'Private data scan', status: 'completed', conclusion: 'success', started_at: hoursAgo(2) },
]

/** The stable v0.3.2 on A (with its beta), master at B whose package.json says `version`. */
function afterStable({ version = '0.3.2', pr = [{ number: 1012, url: 'https://github.com/acme/app/pull/1012' }] } = {}) {
  writeFileSync(fixture, JSON.stringify({
    [`${R}/git/matching-refs/tags/?per_page=100`]: [
      { ref: 'refs/tags/v0.3.2', sha: sha('a'), type: 'commit' },
      { ref: 'refs/tags/v0.3.2-beta.2', sha: sha('a'), type: 'commit' },
    ],
    [`${R}/commits/master`]: [{ sha: sha('b'), date: hoursAgo(1), subject: 'B' }],
    [`${R}/commits/${sha('b')}`]: [{ sha: sha('b'), date: hoursAgo(1), subject: 'B' }],
    [`${R}/compare/${sha('a')}...${sha('b')}?per_page=1`]: [{ status: 'ahead' }],
    [`${R}/commits/${sha('b')}/check-runs?per_page=100`]: green,
    [`${R}/commits/${sha('b')}/pulls`]: [],
    [`${R}/contents/package.json?ref=${sha('b')}`]: pkg(version),
    [`${R}/pulls?state=open&head=acme:changelog-v0.3.2`]: pr,
  }))
}

test('a beta whose package.json is already a stable release is refused: merge the version bump first, with its pull request', async () => {
  afterStable()
  await assert.rejects(planBeta({ commit: sha('b') }), (e) => /package\.json is 0\.3\.2, which is already released as the stable v0\.3\.2: merge the version bump first/.test(e.message) && /#1012/.test(e.message))
  afterStable({ pr: [] })
  await assert.rejects(planBeta({ commit: sha('b') }), (e) => /merge the version bump first/.test(e.message) && !/#\d/.test(e.message))
})

/** The stable v0.3.2 on A, the beta v0.3.3-beta.1 on B with its iPhone build ios-b2120. */
function betaToStable({ pkgAtB = '0.3.3', iosAtB = '0.3.3', platforms = 'server,desktop,ios' } = {}) {
  writeFileSync(fixture, JSON.stringify({
    [`${R}/git/matching-refs/tags/?per_page=100`]: [
      { ref: 'refs/tags/v0.3.2', sha: sha('a'), type: 'commit' },
      { ref: 'refs/tags/v0.3.3-beta.1', sha: sha('b'), type: 'commit' },
      { ref: 'refs/tags/ios-b2120', sha: sha('b'), type: 'commit' },
    ],
    [`${R}/commits/${sha('b')}`]: [{ sha: sha('b'), date: hoursAgo(80), subject: 'B' }],
    [`${R}/compare/${sha('a')}...${sha('b')}?per_page=100`]: [{ sha: sha('b'), subject: 'B' }],
    [`${R}/releases/tags/v0.3.3-beta.1`]: { published_at: hoursAgo(80), body: `iPhone build: 2120. Android: 0.3.2 (180).\nPlatforms: ${platforms}` },
    [`${R}/releases/tags/v0.3.2`]: { body: 'iPhone build: 2100. Android: 0.3.2 (180).' },
    [`${R}/contents/package.json?ref=${sha('b')}`]: pkg(pkgAtB),
    [`${R}/contents/ios/project.yml?ref=${sha('b')}`]: yml(iosAtB),
  }))
}

test('a stable plan: the beta\'s commit and its iPhone build carry the release\'s version', async () => {
  betaToStable()
  const p = await planStable({ commit: sha('b') })
  assert.equal(p.tag, 'v0.3.3')
  assert.deepEqual(p.ios, { build: 2120, version: '0.3.3', tag: 'ios-b2120', sha: sha('b') })
})

test('a stable plan whose iPhone build is another version fails before any tag (not in the App Store job)', async () => {
  betaToStable({ iosAtB: '0.3.2' })
  await assert.rejects(planStable({ commit: sha('b') }), /selected ios needs a build of 0\.3\.3 on this beta \(found 0\.3\.2\)/)
})

test('a stable plan never tags a commit whose package.json says another version', async () => {
  betaToStable({ pkgAtB: '0.3.2' })
  await assert.rejects(planStable({ commit: sha('b') }), /commit bbbbbbbb carries version 0\.3\.2 \(package\.json\), not 0\.3\.3/)
})

test('desktop stable keeps both previous stable phone builds and skips store jobs', async () => {
  betaToStable({ iosAtB: '0.3.2', platforms: 'server,desktop' })
  const p = await planStable({ commit: sha('b') })
  assert.equal(p.ios, null)
  assert.equal(p.android, null)
  assert.deepEqual(p.channelPhones, { ios: { build: 2100 }, android: { versionName: '0.3.2', versionCode: 180 } })
})

test('an approved phone beta can reuse the commit of a desktop beta', async () => {
  betaToStable({ platforms: 'server,desktop' })
  const f = JSON.parse(readFileSync(fixture, 'utf8'))
  f[`${R}/commits/master`] = f[`${R}/commits/${sha('b')}`]
  f[`${R}/commits/${sha('b')}/check-runs?per_page=100`] = green
  writeFileSync(fixture, JSON.stringify(f))
  await assert.rejects(planBeta({ commit: sha('b') }), /already the beta/)
  const p = await planBeta({ commit: sha('b'), platforms: 'ios' })
  assert.equal(p.tag, 'v0.3.3-beta.2')
  assert.equal(p.ios.build, 2120)
  assert.equal(p.android, null)
  assert.equal(p.channelPhones.android.versionCode, 180)
})

test('hotfix from release/X.Y: beta ignores newer-minor master betas and pre-stable betas, respects platform opt-in, stable promotes after 2 h', async () => {
  const { planText } = await import('./release-gh.mjs')
  // v0.4.0 is stable on A (with a later v0.4.0-beta.3 on master commit X before 0.5.0);
  // master is at M with v0.5.0-beta.2 and newer edge phone builds;
  // release/0.4 branched from A to H (0.4.1) with its own desktop/iOS/Android builds.
  const baseFixture = {
    [`${R}/git/matching-refs/tags/?per_page=100`]: [
      { ref: 'refs/tags/v0.4.0', sha: sha('a'), type: 'commit' },
      { ref: 'refs/tags/v0.4.0-beta.3', sha: sha('c'), type: 'commit' },
      { ref: 'refs/tags/v0.5.0-beta.2', sha: sha('m'), type: 'commit' },
      { ref: 'refs/tags/ios-b2200', sha: sha('m'), type: 'commit' },
      { ref: 'refs/tags/android-b300', sha: sha('m'), type: 'commit' },
      { ref: 'refs/tags/desktop-v0.5.210', sha: sha('m'), type: 'commit' },
      { ref: 'refs/tags/ios-b2201', sha: sha('h'), type: 'commit' },
      { ref: 'refs/tags/android-b301', sha: sha('h'), type: 'commit' },
      { ref: 'refs/tags/desktop-v0.4.211', sha: sha('h'), type: 'commit' },
    ],
    [`${R}/commits/release%2F0.4`]: [{ sha: sha('h'), date: hoursAgo(3), subject: 'Hotfix 0.4.1' }],
    [`${R}/commits?sha=release%2F0.4&per_page=60`]: [{ sha: sha('h'), date: hoursAgo(3), subject: 'Hotfix 0.4.1' }, { sha: sha('a'), date: hoursAgo(100), subject: '0.4.0' }],
    [`${R}/commits/${sha('h')}`]: [{ sha: sha('h'), date: hoursAgo(3), subject: 'Hotfix 0.4.1' }],
    [`${R}/commits/${sha('h')}/check-runs?per_page=100`]: green,
    [`${R}/commits/${sha('h')}/pulls`]: [],
    [`${R}/compare/${sha('c')}...${sha('h')}?per_page=1`]: [{ status: 'diverged' }],
    [`${R}/compare/${sha('m')}...${sha('h')}?per_page=1`]: [{ status: 'diverged' }],
    [`${R}/compare/${sha('a')}...${sha('h')}?per_page=1`]: [{ status: 'ahead' }],
    [`${R}/compare/${sha('a')}...${sha('h')}?per_page=100`]: [{ sha: sha('h'), subject: 'Hotfix 0.4.1' }],
    [`${R}/releases/tags/v0.4.0`]: { body: 'iPhone build: 2150. Android: 0.4.0 (250).' },
    [`${R}/releases/tags/desktop-v0.4.211`]: { published_at: hoursAgo(3), assets: [{ name: 'Taskdesk-arm64.dmg' }] },
    [`${R}/contents/package.json?ref=${sha('h')}`]: pkg('0.4.1'),
    [`${R}/contents/ios/project.yml?ref=${sha('h')}`]: yml('0.4.1'),
    [`${R}/contents/CHANGELOG.md?ref=${sha('h')}`]: file('# Changelog\n\n## Unreleased\n\n## 0.4.1 (2026-12-10)\n\n- Fix stable crash.\n'),
    [`${R}/issues?labels=regression&state=open&per_page=100`]: [],
  }
  writeFileSync(fixture, JSON.stringify(baseFixture))

  await assert.rejects(planBeta({ branch: 'feature/foo' }), /Only master or a release\/X\.Y branch may be promoted/)

  // Default server,desktop hotfix beta keeps previous stable phone builds and ignores master's v0.4.0-beta.3 / v0.5.0-beta.2.
  const desktopBeta = await planBeta({ branch: 'release/0.4' })
  assert.equal(desktopBeta.tag, 'v0.4.1-beta.1')
  assert.equal(desktopBeta.branch, 'release/0.4')
  assert.equal(desktopBeta.hotfix, true)
  assert.equal(desktopBeta.platforms, 'server,desktop')
  assert.equal(desktopBeta.since, 'v0.4.0')
  assert.equal(desktopBeta.ios, null)
  assert.equal(desktopBeta.android, null)
  assert.deepEqual(desktopBeta.channelPhones, { ios: { build: 2150 }, android: { versionName: '0.4.0', versionCode: 250 } })
  assert.equal(desktopBeta.desktop.tag, 'desktop-v0.4.211')
  assert.match(planText(desktopBeta, true), /hotfix from release\/0\.4/)

  // Explicit mobile opt-in on the hotfix branch selects the release/0.4 phone builds.
  const allBeta = await planBeta({ branch: 'release/0.4', platforms: 'all' })
  assert.equal(allBeta.tag, 'v0.4.1-beta.1')
  assert.equal(allBeta.platforms, 'all')
  assert.equal(allBeta.ios.build, 2201)
  assert.equal(allBeta.android.versionCode, 301)

  // Now v0.4.1-beta.1 (platforms: all) has been on beta for 3 hours (>= 2 h hotfix rule, < 72 h regular rule).
  writeFileSync(fixture, JSON.stringify({
    ...baseFixture,
    [`${R}/git/matching-refs/tags/?per_page=100`]: [
      ...baseFixture[`${R}/git/matching-refs/tags/?per_page=100`],
      { ref: 'refs/tags/v0.4.1-beta.1', sha: sha('h'), type: 'commit' },
    ],
    [`${R}/releases/tags/v0.4.1-beta.1`]: {
      published_at: hoursAgo(3),
      body: 'Beta of 0.4.1. iPhone build: 2201. Android: 0.4.1 (301). Desktop app: desktop-v0.4.211.\nPlatforms: server,desktop,ios,android',
      assets: [],
    },
  }))

  const stable = await planStable({ branch: 'release/0.4' })
  assert.equal(stable.tag, 'v0.4.1')
  assert.equal(stable.branch, 'release/0.4')
  assert.equal(stable.hotfix, true)
  assert.equal(stable.platforms, 'all')
  assert.equal(stable.ios.build, 2201)
  assert.equal(stable.android.versionCode, 301)
  assert.equal(stable.retag, null)
  assert.deepEqual(stable.changelog, ['- Fix stable crash.'])
  assert.equal(stable.warnings.length, 0)
  assert.match(planText(stable, true), /leaving master's version unchanged/)
})

test('a master beta after a hotfix beta: the hotfix beta (release/0.4, not on master) is not master\'s last beta', async () => {
  // v0.4.0 stable on A; the hotfix v0.4.1-beta.1 on H (release/0.4, not on master); master at M on 0.5.0 with its desktop build.
  const fx = {
    [`${R}/git/matching-refs/tags/?per_page=100`]: [
      { ref: 'refs/tags/v0.4.0', sha: sha('a'), type: 'commit' },
      { ref: 'refs/tags/v0.4.1-beta.1', sha: sha('h'), type: 'commit' },
      { ref: 'refs/tags/desktop-v0.5.300', sha: sha('m'), type: 'commit' },
    ],
    [`${R}/commits/master`]: [{ sha: sha('m'), date: hoursAgo(1), subject: 'M' }],
    [`${R}/commits/${sha('m')}`]: [{ sha: sha('m'), date: hoursAgo(1), subject: 'M' }],
    [`${R}/commits/${sha('m')}/check-runs?per_page=100`]: green,
    [`${R}/commits/${sha('m')}/pulls`]: [],
    [`${R}/compare/${sha('h')}...${sha('m')}?per_page=1`]: [{ status: 'diverged' }],
    [`${R}/compare/${sha('a')}...${sha('m')}?per_page=1`]: [{ status: 'ahead' }],
    [`${R}/compare/${sha('a')}...${sha('m')}?per_page=100`]: [{ sha: sha('m'), subject: 'M' }],
    [`${R}/releases/tags/v0.4.0`]: { body: 'iPhone build: 2150. Android: 0.4.0 (250).' },
    [`${R}/releases/tags/desktop-v0.5.300`]: { published_at: hoursAgo(1), assets: [{ name: 'Taskdesk-arm64.dmg' }] },
    [`${R}/contents/package.json?ref=${sha('m')}`]: pkg('0.5.0'),
  }
  writeFileSync(fixture, JSON.stringify(fx))
  const p = await planBeta({ commit: sha('m') })
  assert.equal(p.tag, 'v0.5.0-beta.1')
  assert.equal(p.since, 'v0.4.0')
  assert.equal(p.desktop.tag, 'desktop-v0.5.300')
})
