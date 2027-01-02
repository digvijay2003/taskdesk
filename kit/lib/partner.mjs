// Partner check (part of the coordinator): while a coordinator session runs, it looks every 30 minutes
// (a session cron job) for new Slack messages from the team partner and works them in. Read-only on
// the Slack side; silent when nothing is new. See docs/coordinator.md#partner-check.
//
// Config: "partner" in the profile.json of each active profile (a personal profile, e.g. alice's
// names Bob and bob's names Alice; the last profile wins per key), then "partner" in
// ~/.config/taskdesk/config.json (setup --partner-slack/--partner-dm/--partner-name/--partner-interval).
// config.partnerCheck === false (setup --no-partner-check) turns it off on this Mac.
//   { "name": "Bob", "slackUser": "U…", "slackDm": "D…", "everyMinutes": 30 }
// State: <coordinator state folder>/partner-check.json ({ "lastCheck": ISO }), local, never in a repo.
import path from 'node:path'
import { stateDir } from './coordinator.mjs'
import { slackAfterDay } from './inboxsync.mjs'
import { CONFIG_DIR, KIT, readJson, writeJson } from './util.mjs'
import { profileJson } from './profiles.mjs'

export const DEFAULT_MINUTES = 30
/** The marker the cron job's prompt starts with, so a session finds its own job in CronList. */
export const MARKER = '[taskdesk partner check]'
const FIRST_WINDOW_H = 24 // no check yet: look back one day
const MAX_WINDOW_D = 7 // a session cron job lives 7 days; never look back further

const loadCfg = () => readJson(path.join(CONFIG_DIR, 'config.json'), {})

/** Every interval the cron job can run at: a divisor of 60 minutes, or whole hours that divide a day. */
export function validMinutes(n) {
  if (!Number.isInteger(n) || n < 5) return false
  if (n <= 60) return 60 % n === 0
  return n % 60 === 0 && 24 % (n / 60) === 0
}

/** Cron expression for the interval, off the full and half hour (minute 7) so it does not pile up with other jobs. */
export function cronFor(minutes) {
  if (!validMinutes(minutes)) throw new Error(`Partner check interval ${minutes} min: use a divisor of 60 (5, 10, 15, 20, 30, 60) or whole hours that divide a day (120, 180, 240, 360, 480, 720, 1440)`)
  if (minutes <= 60) {
    const first = 7 % minutes
    const mins = []
    for (let m = first; m < 60; m += minutes) mins.push(m)
    return `${mins.join(',')} * * * *`
  }
  const h = minutes / 60
  return h === 24 ? '7 9 * * *' : `7 */${h} * * *`
}

/**
 * The partner settings of this Mac, merged from the active profiles and config.json, plus where each
 * value came from. { partner, from, on, off, missing }.
 */
export function partnerConfig(config = loadCfg(), kit = KIT) {
  const partner = {}
  const from = []
  for (const p of config.profiles ?? []) {
    const v = profileJson(p, { kit, config })?.partner
    if (v && typeof v === 'object') {
      Object.assign(partner, v)
      from.push(`profile ${p}`)
    }
  }
  if (config.partner && typeof config.partner === 'object') {
    Object.assign(partner, config.partner)
    from.push('setup')
  }
  if (partner.everyMinutes === undefined) partner.everyMinutes = DEFAULT_MINUTES
  const missing = [!partner.slackUser && 'slackUser', !partner.slackDm && 'slackDm'].filter(Boolean)
  const off = config.partnerCheck === false
  return { partner, from, missing, off, on: !off && !missing.length && validMinutes(partner.everyMinutes) }
}

/** The Slack connectors registered with the kit (plain "slack" or "slack-<account>"). */
export function slackConnectors(connectors = readJson(path.join(CONFIG_DIR, 'connectors.json'), { connectors: {} }).connectors ?? {}) {
  return Object.entries(connectors)
    .filter(([name, c]) => name === 'slack' || name.startsWith('slack-') || c?.recipe === 'slack')
    .map(([name]) => name)
    .sort()
}

const statePath = (c = loadCfg()) => path.join(stateDir(c), 'partner-check.json')
export const readState = (file = statePath()) => readJson(file, {})

/** The window of the next check: since the last check (at most 7 days back), or the last 24 hours. */
export function window(state = readState(), now = Date.now()) {
  const last = Date.parse(state.lastCheck ?? '')
  const floor = now - MAX_WINDOW_D * 864e5
  const since = Number.isFinite(last) ? Math.max(last, floor) : now - FIRST_WINDOW_H * 36e5
  return { since: new Date(since).toISOString(), until: new Date(now).toISOString(), first: !Number.isFinite(last) }
}

/** The prompt of the session cron job. Short: the skill's "Partner check" section has the rules. */
export function jobPrompt(p) {
  const who = p.name || 'the partner'
  return (
    `${MARKER} Run \`taskdesk partner\` and follow the "Partner check" section of the subagents skill: ` +
    `read only the Slack DM ${p.slackDm} with ${who} (thread replies too) and a search for messages from ${p.slackUser} since the window start, ` +
    'with the Slack connector it names. Nothing new: say nothing, no status report. ' +
    `New: one short table for the owner; factual questions answered in the owner's Slack style (one message per topic); decisions only reported; tasks into the workflow. ` +
    'Then run the `taskdesk partner seen --at …` command it printed.'
  )
}

/** Lines of `taskdesk partner`. */
export function partnerLines({ config = loadCfg(), kit = KIT, connectors, state, now = Date.now() } = {}) {
  const pc = partnerConfig(config, kit)
  const { partner: p } = pc
  if (pc.off) return ['Partner check: off on this Mac (taskdesk setup --partner-check turns it on again)']
  if (pc.missing.length)
    return [
      `Partner check: not configured (missing ${pc.missing.join(', ')}).`,
      'Add "partner" to your personal profile (profiles/<you>/profile.json) or run:',
      '  taskdesk setup --partner-name <name> --partner-slack <their Slack user id> --partner-dm <your DM channel id>',
      'See docs/coordinator.md#partner-check.',
    ]
  if (!validMinutes(p.everyMinutes)) return [`Partner check: interval ${p.everyMinutes} min is not usable (use 5, 10, 15, 20, 30, 60 or whole hours that divide a day: taskdesk setup --partner-interval 30)`]
  const slack = slackConnectors(connectors)
  const w = window(state ?? readState(statePath(config)), now)
  const unix = s => Math.floor(Date.parse(s) / 1000)
  return [
    `Partner:  ${p.name || '(no name)'}, Slack user ${p.slackUser}, DM ${p.slackDm} (${pc.from.join(' + ')})`,
    `Slack:    ${slack.length ? `${slack.join(', ')} (tools mcp__${slack[0]}__…)` : 'no Slack connector registered (taskdesk add slack)'}`,
    `Every:    ${p.everyMinutes} min, cron "${cronFor(p.everyMinutes)}"`,
    `Window:   since ${w.since} (Unix ${unix(w.since)}${w.first ? ', no check yet: last 24 hours' : ''}) until ${w.until}`,
    `Search:   from:<@${p.slackUser}> after:${slackAfterDay(Date.parse(w.since))} (then drop messages older than the window)`,
    `After:    taskdesk partner seen --at ${w.until}`,
    `Job:      ${jobPrompt(p)}`,
  ]
}

/** `taskdesk partner [seen [--at iso]]`. */
export function partnerCommand(args = [], { at } = {}) {
  const [sub] = args
  if (!sub || sub === 'show') return void console.log(partnerLines().join('\n'))
  if (sub === 'seen') {
    const t = at === undefined ? Date.now() : Date.parse(at)
    if (!Number.isFinite(t)) throw new Error('taskdesk partner seen [--at <ISO time>]')
    if (t > Date.now() + 6e4) throw new Error('taskdesk partner seen: --at lies in the future')
    const file = statePath()
    const st = readState(file)
    // Never move the window back (two checks that overlap).
    if (!(Date.parse(st.lastCheck ?? '') >= t)) st.lastCheck = new Date(t).toISOString()
    writeJson(file, st, { mode: 0o644 })
    return void console.log(`Partner check: last check ${st.lastCheck}`)
  }
  throw new Error('taskdesk partner [show|seen [--at <ISO time>]]')
}

/** The doctor line. */
export function doctorLine(config = loadCfg(), kit = KIT) {
  const pc = partnerConfig(config, kit)
  const { partner: p } = pc
  if (pc.off) return 'off on this Mac (taskdesk setup --partner-check)'
  if (pc.missing.length) return 'not configured (a "partner" in your personal profile, or taskdesk setup --partner-slack … --partner-dm …; docs/coordinator.md#partner-check)'
  if (!validMinutes(p.everyMinutes)) return `interval ${p.everyMinutes} min not usable (taskdesk setup --partner-interval 30)`
  const slack = slackConnectors()
  const st = readState(statePath(config))
  return (
    `${p.name || p.slackUser} on Slack every ${p.everyMinutes} min (${pc.from.join(' + ')})` +
    `${config.coordinator ? '' : ', runs once the coordinator is on (taskdesk setup --coordinator)'}` +
    `${slack.length ? '' : ', no Slack connector yet (taskdesk add slack)'}` +
    `; last check ${st.lastCheck ?? 'none yet'}`
  )
}
