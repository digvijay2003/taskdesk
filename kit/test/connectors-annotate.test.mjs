// `taskdesk list` and `taskdesk doctor` fill in where connectors come from and how they log in (lib/connectors.mjs
// `annotate`). That waits for the network (Anthropic's directory, the login probes); a change another process makes to
// connectors.json meanwhile (Settings › Connectors runs `taskdesk level`, `remove`, `add`) must stay.
// Run: node --test test/connectors-annotate.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckannotate-')))
process.env.HOME = root
process.env.TASKDESK_KIT_HOME = path.join(root, 'kit')
fs.mkdirSync(process.env.TASKDESK_KIT_HOME, { recursive: true })
const FILE = path.join(process.env.TASKDESK_KIT_HOME, 'connectors.json')
const { annotate, loadConnectors, setLevel } = await import('../lib/connectors.mjs')

const write = connectors => fs.writeFileSync(FILE, JSON.stringify({ connectors }))
const tick = () => new Promise(r => setTimeout(r, 20))

test('annotate: a level, a removal or a new connector made while it waits for the network stays', async () => {
  write({
    // A recipe connector as `taskdesk add` saves it: no `trust` yet, so annotate fills it in and saves.
    linear: { source: 'recipe', recipe: 'linear', type: 'http', url: 'https://mcp.linear.app/mcp', headers: { Authorization: 'Bearer ${LINEAR_API_KEY}' } },
    // No key and no login method yet: annotate probes how it logs in.
    docs: { source: 'url', type: 'http', url: 'https://docs.example.com/mcp' },
    notion: { source: 'url', trust: 'own', type: 'http', url: 'https://notion.example.com/mcp', login: 'login' },
    old: { source: 'url', trust: 'own', type: 'http', url: 'https://old.example.com/mcp', login: 'login' },
    mail: { source: 'url', trust: 'own', type: 'http', url: 'https://mail.example.com/mcp', login: 'login' },
  })
  // The directory download and the login probe each wait until the test lets them go (offline then).
  const gate = () => { let open; const p = new Promise(r => (open = r)); return { p, open } }
  const listing = gate()
  const probe = gate()
  const realFetch = globalThis.fetch
  globalThis.fetch = async url => {
    await (String(url).includes('docs.example.com') ? probe.p : listing.p)
    throw new Error('offline')
  }
  try {
    const running = annotate()
    await tick()
    // While the directory downloads: the person sets notion to "Never for agents" and removes old.
    setLevel('notion', 'never', { reg: () => {}, unreg: () => {} })
    const now = loadConnectors()
    delete now.old
    write(now)
    listing.open()
    await tick()
    // While the login probe runs: mail is set to "Asks you", a new connector is added.
    setLevel('mail', 'approval', { reg: () => {}, unreg: () => {} })
    write({ ...loadConnectors(), fresh: { source: 'url', trust: 'own', type: 'http', url: 'https://fresh.example.com/mcp', login: 'login' } })
    probe.open()
    await running
  } finally {
    globalThis.fetch = realFetch
  }
  const c = loadConnectors()
  assert.equal(c.notion.level, 'never', '"Never for agents" set while the directory downloaded')
  assert.equal(c.old, undefined, 'removed while the directory downloaded')
  assert.equal(c.mail.level, 'approval', '"Asks you" set while the login probe ran')
  assert.ok(c.fresh, 'added while the login probe ran')
  // What annotate is for still happens.
  assert.equal(c.linear.trust, 'tested')
  assert.equal(c.docs.login, 'unknown')
})

test('annotate: nothing to fill in leaves the file as it is', async () => {
  write({ notion: { source: 'url', trust: 'own', type: 'http', url: 'https://notion.example.com/mcp', login: 'login', level: 'never' } })
  const before = fs.readFileSync(FILE, 'utf8')
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => { throw new Error('offline') }
  try {
    await annotate()
  } finally {
    globalThis.fetch = realFetch
  }
  assert.equal(fs.readFileSync(FILE, 'utf8'), before)
})
