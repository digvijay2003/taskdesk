#!/usr/bin/env node
// For each of our setups (kit/connectors/README.md), whether the registries caught up: looks the service up in the
// official MCP Registry and GitHub's MCP Registry and prints keep, review or drop candidate with the reason. Needs the
// network; not a test. A drop candidate is the same server (address or package) signing in the same way; review is
// the service's own entry that differs, or a `beats` entry that is gone.
//   node kit/scripts/setups-drift.mjs [id …]
import { registry } from '../lib/catalog.mjs'
import { builtinManifests, sameServer } from '../lib/manifest.mjs'
import { packageKey, repoKey } from '../lib/popularity.mjs'
import { githubList } from './registries.mjs'

const only = process.argv.slice(2)
const gh = await githubList().catch(() => [])
const bare = u => String(u ?? '').replace(/\/+$/, '').toLowerCase()
const lookup = async q => (await registry(q).catch(() => [])).filter(e => !e.unsupported)
for (const m of builtinManifests().filter(m => !only.length || only.includes(m.id))) {
  const word = (m.serviceDomain ?? m.id).split('.')[0]
  const seen = new Map()
  for (const q of [`.${word}/`, `.${word}.`, word]) for (const e of await lookup(q)) seen.set(e.registryName, e)
  const found = [...seen.values()]
  const own = found.filter(e => e.publisher?.domain && m.serviceDomain && (e.publisher.domain === m.serviceDomain || e.publisher.domain.endsWith(`.${m.serviceDomain}`)))
  const same = found.filter(e => sameServer(m, e))
  const ghSame = gh.filter(g => (m.server.url && g.urls.includes(bare(m.server.url))) || (packageKey(m.server.package) && g.packages.includes(packageKey(m.server.package))) || (repoKey(m.repository) && g.repo === repoKey(m.repository)))
  const why = m.setup?.why
  let verdict = 'keep'
  const notes = []
  for (const e of same) {
    const sameSignIn = (e.auth?.kind ?? 'none') === (m.auth?.kind ?? 'none')
    notes.push(`${e.registryName} is the same server, ${sameSignIn ? 'signing in the same way' : `signing in by ${e.auth?.kind} (ours: ${m.auth?.kind})`}`)
    verdict = sameSignIn && why !== 'account' && why !== 'this-computer' ? 'drop candidate' : verdict === 'keep' ? 'review' : verdict
  }
  for (const e of own.filter(e => !same.includes(e))) {
    notes.push(`${e.registryName}: the service's own entry (${e.server?.url ?? e.server?.package?.name ?? '?'})`)
    if (verdict === 'keep') verdict = 'review'
  }
  if (why === 'more-power' && m.setup?.beats && !found.some(e => e.registryName === m.setup.beats) && !(await lookup(m.setup.beats)).some(e => e.registryName === m.setup.beats)) {
    notes.push(`the entry it beats (${m.setup.beats}) is gone`)
    if (verdict === 'keep') verdict = 'review'
  }
  if (ghSame.length) notes.push(`GitHub lists it: ${ghSame.map(g => `${g.name} (${g.stars ?? '?'} stars)`).join(', ')}`)
  console.log(`${m.id.padEnd(16)} ${verdict.padEnd(15)} ${why}: ${m.setup?.reason ?? ''}`)
  for (const n of notes) console.log(`${' '.repeat(33)}${n}`)
}
