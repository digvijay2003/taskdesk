#!/usr/bin/env node
// Which Cua Driver release to update to, or nothing. install.sh asks once a day (the update job runs it every 5 minutes).
// Only stable releases (`cua-driver-rs-v<x.y.z>`, no nightly tag) that are out for 3 days (the repo's
// supply-chain rule), and only a newer version than the installed one. Old drivers miss background-input fixes, so
// agents kept failing on things a newer driver does (Open panels, Electron windows). Pure part tested in
// scripts/cua-update.test.mjs.
//   node scripts/cua-update.mjs <installed version>   prints the version to install, or nothing

import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const DAY = 24 * 3600_000
export const MIN_AGE_MS = 3 * DAY

const parse = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? '').trim())?.slice(1).map(Number) ?? null
export function newer(a, b) {
  const x = parse(a), y = parse(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

/** The newest stable release at least 3 days old that is newer than `installed`, or null. */
export function pickUpdate(releases, installed, now = Date.now()) {
  if (!parse(installed) || !Array.isArray(releases)) return null
  let best = null
  for (const r of releases) {
    const v = /^cua-driver-rs-v(\d+\.\d+\.\d+)$/.exec(r?.tag_name ?? '')?.[1]
    // No check of GitHub's prerelease flag: trycua sets it on every cua-driver-rs release (also the ones its own
    // check-update calls stable), so skipping it kept every Mac on its first version. The tag tells stable from nightly.
    if (!v || r.draft) continue
    const at = Date.parse(r.published_at ?? '')
    if (!Number.isFinite(at) || now - at < MIN_AGE_MS) continue
    if (newer(v, installed) && (!best || newer(v, best))) best = v
  }
  return best
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const installed = (process.argv[2] ?? '').replace(/^cua-driver\s+/, '')
  try {
    // trycua's monorepo publishes many kinds of releases (100 are about 10 days): up to 5 pages back.
    for (let page = 1; page <= 5; page++) {
      const res = await fetch(`https://api.github.com/repos/trycua/cua/releases?per_page=100&page=${page}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'taskdesk-install' }, signal: AbortSignal.timeout(15_000) })
      if (!res.ok) process.exit(0)
      const list = await res.json()
      const v = pickUpdate(list, installed)
      if (v) { process.stdout.write(v); break }
      if (!Array.isArray(list) || list.length < 100) break
    }
  } catch { /* offline: try again tomorrow */ }
}
