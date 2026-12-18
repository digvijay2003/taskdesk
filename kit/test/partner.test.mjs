// Partner check: config from the personal profiles and setup, cron expression, window, CLI.
// Run: node --test test/*.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { MARKER, cronFor, doctorLine, jobPrompt, partnerConfig, partnerLines, slackConnectors, validMinutes, window } from '../lib/partner.mjs'

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpartner-')))

test('interval and cron expression: off the full and half hour, only usable intervals', () => {
  assert.equal(cronFor(30), '7,37 * * * *')
  assert.equal(cronFor(15), '7,22,37,52 * * * *')
  assert.equal(cronFor(60), '7 * * * *')
  assert.equal(cronFor(5), '2,7,12,17,22,27,32,37,42,47,52,57 * * * *')
  assert.equal(cronFor(120), '7 */2 * * *')
  assert.equal(cronFor(1440), '7 9 * * *')
  for (const bad of [0, 4, 7, 25, 45, 90, 300, 30.5, NaN]) {
    assert.equal(validMinutes(bad), false, String(bad))
    assert.throws(() => cronFor(bad), /divisor of 60/)
  }
})

test('both directions: each personal profile names the other as partner', () => {
  const kit = tmp()
  const profiles = {
    team: {},
    bob: { partner: { name: 'Alice', slackUser: 'U11111111', slackDm: 'D33333333', everyMinutes: 30 } },
    alice: { partner: { name: 'Bob', slackUser: 'U22222222', slackDm: 'D33333333', everyMinutes: 30 } },
  }
  for (const [name, p] of Object.entries(profiles)) {
    fs.mkdirSync(path.join(kit, 'profiles', name), { recursive: true })
    fs.writeFileSync(path.join(kit, 'profiles', name, 'profile.json'), JSON.stringify(p))
  }
  const j = partnerConfig({ profiles: ['team', 'bob'] }, kit)
  assert.equal(j.on, true)
  assert.deepEqual(j.partner, profiles.bob.partner)
  assert.deepEqual(j.from, ['profile bob'])
  const t = partnerConfig({ profiles: ['team', 'alice'] }, kit)
  assert.equal(t.on, true)
  assert.equal(j.partner.slackDm, t.partner.slackDm, 'one DM channel, seen from both sides')
  // The shared profile carries no partner; neither does the kit's own team profile.
  assert.equal(partnerConfig({ profiles: ['team'] }, kit).on, false)
  assert.equal(partnerConfig({ profiles: ['team'] }, KIT).on, false)
  fs.rmSync(kit, { recursive: true, force: true })
})

test('setup values win over the profiles, --no-partner-check turns it off, missing ids keep it off', () => {
  const kit = tmp()
  fs.mkdirSync(path.join(kit, 'profiles', 'me'), { recursive: true })
  fs.writeFileSync(path.join(kit, 'profiles', 'me', 'profile.json'), JSON.stringify({ partner: { name: 'Ann', slackUser: 'U11111111', slackDm: 'D11111111' } }))
  let c = partnerConfig({ profiles: ['me'] }, kit)
  assert.equal(c.on, true)
  assert.equal(c.partner.everyMinutes, 30, 'default interval')
  c = partnerConfig({ profiles: ['me'], partner: { everyMinutes: 15, name: 'Bea' } }, kit)
  assert.deepEqual([c.partner.name, c.partner.everyMinutes, c.partner.slackUser], ['Bea', 15, 'U11111111'])
  assert.deepEqual(c.from, ['profile me', 'setup'])
  c = partnerConfig({ profiles: ['me'], partnerCheck: false }, kit)
  assert.equal(c.on, false)
  assert.equal(c.off, true)
  assert.match(doctorLine({ profiles: ['me'], partnerCheck: false }, kit), /^off on this Mac/)
  c = partnerConfig({ profiles: [], partner: { slackUser: 'U11111111' } }, kit)
  assert.deepEqual(c.missing, ['slackDm'])
  assert.equal(c.on, false)
  assert.match(doctorLine({ profiles: [] }, kit), /^not configured/)
  assert.equal(partnerConfig({ profiles: ['me'], partner: { everyMinutes: 45 } }, kit).on, false, 'unusable interval')
  fs.rmSync(kit, { recursive: true, force: true })
})

test('window: since the last check, 24 hours the first time, never more than 7 days back', () => {
  const now = Date.parse('2026-11-16T12:00:00Z')
  assert.deepEqual(window({}, now), { since: '2026-11-15T12:00:00.000Z', until: '2026-11-16T12:00:00.000Z', first: true })
  assert.equal(window({ lastCheck: '2026-11-16T11:37:00.000Z' }, now).since, '2026-11-16T11:37:00.000Z')
  assert.equal(window({ lastCheck: '2026-10-01T00:00:00.000Z' }, now).since, '2026-11-09T12:00:00.000Z')
})

test('Slack connector: plain or per account, by name or recipe', () => {
  assert.deepEqual(slackConnectors({ 'slack-acme': { recipe: 'slack' }, linear: {}, 'google-x': {} }), ['slack-acme'])
  assert.deepEqual(slackConnectors({ slack: {}, work: { recipe: 'slack' } }), ['slack', 'work'])
  assert.deepEqual(slackConnectors({}), [])
})

test('job prompt and lines: marker, Slack only, silent when nothing is new, seen command', () => {
  const p = { name: 'Alice', slackUser: 'U11111111', slackDm: 'D33333333', everyMinutes: 30 }
  const prompt = jobPrompt(p)
  assert.ok(prompt.startsWith(MARKER))
  assert.match(prompt, /D33333333/)
  assert.match(prompt, /U11111111/)
  assert.match(prompt, /Nothing new: say nothing/)
  assert.doesNotMatch(prompt, /github|pull request/i)
  const kit = tmp()
  fs.mkdirSync(path.join(kit, 'profiles', 'bob'), { recursive: true })
  fs.writeFileSync(path.join(kit, 'profiles', 'bob', 'profile.json'), JSON.stringify({ partner: p }))
  const lines = partnerLines({
    config: { profiles: ['bob'] },
    kit,
    connectors: { 'slack-acme': { recipe: 'slack' } },
    state: { lastCheck: '2026-11-16T11:37:00.000Z' },
    now: Date.parse('2026-11-16T12:07:00Z'),
  }).join('\n')
  assert.match(lines, /Partner: {2}Alice, Slack user U11111111, DM D33333333 \(profile bob\)/)
  assert.match(lines, /Slack: {4}slack-acme \(tools mcp__slack-acme__…\)/)
  assert.match(lines, /Every: {4}30 min, cron "7,37 \* \* \* \*"/)
  assert.match(lines, /Window: {3}since 2026-11-16T11:37:00.000Z \(Unix 1794829020\) until 2026-11-16T12:07:00.000Z/)
  assert.match(lines, /Search: {3}from:<@U11111111> after:2026-11-15/)
  assert.match(lines, /After: {4}taskdesk partner seen --at 2026-11-16T12:07:00.000Z/)
  assert.match(partnerLines({ config: { profiles: [] }, kit: KIT }).join('\n'), /not configured/)
  fs.rmSync(kit, { recursive: true, force: true })
})

test('CLI: taskdesk partner and partner seen, state in the coordinator folder', () => {
  const home = tmp()
  const kitHome = path.join(home, '.config', 'taskdesk')
  const coord = path.join(home, 'coord')
  fs.mkdirSync(kitHome, { recursive: true })
  // The personal profile lives in a private profile folder outside the kit (TASKDESK_PROFILE_DIRS).
  const priv = path.join(home, 'private', 'profiles')
  fs.mkdirSync(path.join(priv, 'alice'), { recursive: true })
  fs.writeFileSync(path.join(priv, 'alice', 'profile.json'), JSON.stringify({ partner: { name: 'Bob', slackUser: 'U22222222', slackDm: 'D33333333', everyMinutes: 30 } }))
  fs.writeFileSync(path.join(kitHome, 'config.json'), JSON.stringify({ profiles: ['alice'], coordinator: true, coordinatorDir: coord }))
  const env = { ...process.env, HOME: home, TASKDESK_KIT_HOME: kitHome, TASKDESK_PROFILE_DIRS: priv }
  const run = (...a) => spawnSync(process.execPath, [path.join(KIT, 'bin', 'dreamshift'), ...a], { env, encoding: 'utf8' })
  // Times near now: the window reaches back at most a week, so fixed dates broke the test a week later.
  const iso = (h) => new Date(Math.floor((Date.now() - h * 3_600_000) / 60_000) * 60_000).toISOString()
  const seen = iso(2)
  const older = iso(3)
  let r = run('partner')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /Partner: {2}Bob, Slack user U22222222/)
  assert.match(r.stdout, /no Slack connector registered/)
  assert.match(r.stdout, /no check yet: last 24 hours/)
  r = run('partner', 'seen', '--at', seen)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(fs.readFileSync(path.join(coord, 'partner-check.json'), 'utf8')).lastCheck, seen)
  r = run('partner', 'seen', '--at', older)
  assert.equal(JSON.parse(fs.readFileSync(path.join(coord, 'partner-check.json'), 'utf8')).lastCheck, seen, 'never moves back')
  r = run('partner', 'seen', '--at', 'soon')
  assert.notEqual(r.status, 0)
  r = run('partner', 'seen', '--at', '2999-01-01T00:00:00Z')
  assert.match(r.stderr, /in the future/)
  r = run('partner')
  assert.ok(r.stdout.includes(`since ${seen}`), r.stdout)
  fs.writeFileSync(path.join(kitHome, 'config.json'), JSON.stringify({ profiles: ['alice'], partnerCheck: false }))
  assert.match(run('partner').stdout, /off on this Mac/)
  fs.rmSync(home, { recursive: true, force: true })
})
