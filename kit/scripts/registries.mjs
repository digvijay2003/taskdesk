// Used by setups-drift.mjs (a maintainer script, needs the network): GitHub's MCP Registry,
// the Majestic Million (CC BY 3.0, Majestic-12 Ltd) and monthly package downloads, read the way the service reads them
// (server/connectorgithub.ts, server/connectorpopularity.ts).
import { fromRegistry } from '../lib/manifest.mjs'
import { DOMAIN_RANKS_URL, packageKey, readRanks, repoKey } from '../lib/popularity.mjs'

const UA = { 'user-agent': 'dreamshift-connector-scripts', accept: 'application/json' }

/** GitHub's list (v0.1: server.json, GitHub's facts in _meta): { name, displayName, stars, org, repo, urls, packages,
 *  manifest } per server, and the bytes it took. */
export async function githubList() {
  const out = []
  let cursor = null
  let bytes = 0
  for (let page = 0; page < 60; page++) {
    const u = new URL('https://api.mcp.github.com/v0.1/servers')
    u.searchParams.set('limit', '100')
    if (cursor) u.searchParams.set('cursor', cursor)
    const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(60000) })
    if (!r.ok) throw new Error(`api.mcp.github.com answered ${r.status}`)
    const text = await r.text()
    bytes += Buffer.byteLength(text)
    const j = JSON.parse(text)
    for (const item of j.servers ?? []) {
      const s = item.server ?? {}
      const x = s._meta?.['io.modelcontextprotocol.registry/publisher-provided']?.github ?? {}
      if (!s.name) continue
      out.push({
        name: s.name,
        displayName: x.displayName,
        stars: typeof x.stargazerCount === 'number' ? x.stargazerCount : null,
        org: x.isInOrganization === true,
        repo: repoKey(s.repository?.url) ?? (x.nameWithOwner ? x.nameWithOwner.toLowerCase() : null),
        urls: (s.remotes ?? []).map(r => String(r.url ?? '').replace(/\/+$/, '').toLowerCase()).filter(Boolean),
        packages: (s.packages ?? []).map(p => packageKey({ type: p.registryType, name: p.identifier })).filter(Boolean),
        manifest: fromRegistry(s),
      })
    }
    cursor = j.metadata?.nextCursor ?? j.metadata?.next_cursor ?? null
    if (!cursor) break
  }
  out.bytes = bytes
  return out
}

/** The Majestic Million's top 100,000 as a Map domain → rank, streamed (TASKDESK_DOMAIN_RANKS_URL: off or a CSV of your own). */
export async function domainRanks() {
  const url = process.env.TASKDESK_DOMAIN_RANKS_URL || DOMAIN_RANKS_URL
  if (url === 'off') return new Map()
  const r = await fetch(url, { headers: { 'user-agent': UA['user-agent'] }, signal: AbortSignal.timeout(300000) })
  if (!r.ok || !r.body) throw new Error(`${new URL(url).host} answered ${r.status}`)
  return (await readRanks(r.body)).ranks
}

/** Monthly downloads of "npm:<name>" / "pypi:<name>" keys (PyPI one a second). */
export async function downloads(keys) {
  const out = new Map()
  const npm = [...new Set(keys.filter(k => k.startsWith('npm:')).map(k => k.slice(4)))]
  const plain = npm.filter(n => !n.startsWith('@'))
  for (let i = 0; i < plain.length; i += 128) {
    const batch = plain.slice(i, i + 128)
    try {
      const j = await (await fetch(`https://api.npmjs.org/downloads/point/last-month/${batch.map(encodeURIComponent).join(',')}`, { headers: UA })).json()
      for (const n of batch) out.set(`npm:${n}`, (batch.length === 1 ? j : j?.[n])?.downloads ?? null)
    } catch {}
  }
  for (const n of npm.filter(n => /^@[a-z0-9._~-]+\/[a-z0-9._~-]+$/i.test(n))) {
    try {
      out.set(`npm:${n}`, (await (await fetch(`https://api.npmjs.org/downloads/point/last-month/${n}`, { headers: UA })).json())?.downloads ?? null)
    } catch {}
  }
  for (const k of [...new Set(keys.filter(k => k.startsWith('pypi:')))]) {
    await new Promise(r => setTimeout(r, 1000))
    try {
      const r = await fetch(`https://pypistats.org/api/packages/${encodeURIComponent(k.slice(5))}/recent`, { headers: UA })
      if (r.status === 429) break
      out.set(k, (await r.json())?.data?.last_month ?? null)
    } catch {}
  }
  return out
}

/** Stars of a repository from GitHub's API (no token: 60 calls an hour). */
export async function repoStars(repo) {
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}`, { headers: UA })
    return r.ok ? ((await r.json()).stargazers_count ?? null) : null
  } catch {
    return null
  }
}
