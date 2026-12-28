// Telemetry: every setup of our own (kit/connectors/*.json) is audited, and the ones that have a switch have it on.
// A new setup fails here until someone has checked the tool against its documentation and written the result into AUDIT.
// Connectors that come from a registry start with the environment of server/env.ts (cleanEnv), which carries
// DO_NOT_TRACK=1 for every tool a session starts.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const DIR = path.resolve(import.meta.dirname, '..', 'connectors')
const read = (id) => JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8'))

const REMOTE = { kind: 'remote', note: 'the vendor runs it: nothing of it starts on a computer of ours' }
/** What each setup does about telemetry (checked 2026-12-26 against the tool's own documentation or package). */
const AUDIT = {
  asana: REMOTE, attio: REMOTE, box: REMOTE, clickup: REMOTE, cloudflare: REMOTE, datadog: REMOTE, framer: REMOTE,
  github: REMOTE, intercom: REMOTE, linear: REMOTE, mailchimp: REMOTE, mixpanel: REMOTE, mongodb: REMOTE, netlify: REMOTE,
  pagerduty: REMOTE, qonto: REMOTE, square: REMOTE, zoom: REMOTE,
  'chrome-devtools': { kind: 'flags', args: ['--no-usage-statistics', '--no-performance-crux'] },
  'cua-driver': { kind: 'env', env: { CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', DO_NOT_TRACK: '1' } },
  google: { kind: 'none', note: 'workspace-mcp 2.7.0: README states no usage reporting or analytics; OpenTelemetry is an optional extra we do not install' },
  ms365: { kind: 'none', note: '@softeria/ms-365-mcp-server 0.193.0: no telemetry or analytics dependency in the package' },
  hubspot: { kind: 'none', note: '@hubspot/mcp-server 0.4.0: dependencies are the MCP SDK, dotenv and zod only' },
  calcom: { kind: 'none', note: '@calcom/cal-mcp 0.0.6: dependencies are the MCP SDK and an OpenAPI helper only' },
  slack: { kind: 'none', note: 'slack-mcp-server 1.3.0: no dependencies, its README names no telemetry' },
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))

test('every setup of ours has a telemetry audit entry, and no entry is left over', () => {
  assert.deepEqual(files.filter((id) => !AUDIT[id]), [], 'audit the new setup against its documentation, then add it to AUDIT')
  assert.deepEqual(Object.keys(AUDIT).filter((id) => !files.includes(id)), [], 'a setup was deleted: drop its AUDIT entry')
})

test('a vendor-run setup starts nothing here, any other one starts a package or a local app', () => {
  for (const id of files) {
    const m = read(id)
    const local = (m.packages ?? []).length > 0 || !!m._meta?.['dev.dreamshift/connector']?.thisMachine
    assert.equal(AUDIT[id].kind === 'remote', !local, id)
  }
})

test('setups with a switch have it on', () => {
  for (const [id, a] of Object.entries(AUDIT)) {
    if (a.kind === 'flags') {
      const args = read(id).packages.flatMap((p) => (p.packageArguments ?? []).map((x) => x.value))
      for (const flag of a.args) assert.ok(args.includes(flag), `${id}: ${flag}`)
    }
    if (a.kind === 'env') {
      const env = read(id)._meta['dev.dreamshift/connector'].thisMachine.env ?? {}
      for (const [k, v] of Object.entries(a.env)) assert.equal(env[k], v, `${id}: ${k}`)
    }
  }
})
