#!/usr/bin/env node
// pnpm licenses:check: every installed dependency must have a permissive license, or be a reviewed exception below.
// Production dependencies run with Dreamshift (and some ship inside its builds); dev dependencies that end up in the web
// build (fonts, React, xterm, marked, DOMPurify) are checked too. Fails on GPL, AGPL, LGPL, SSPL, unknown or missing
// licenses that are not an exception. Needs `pnpm install` first. The list depends on the platform (prebuilt binaries
// such as @img/sharp-* differ between Linux and macOS), so the exceptions match by name pattern.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

/** SPDX ids that may be used without a note: permissive, or file-level copyleft (MPL) we do not modify. */
export const ALLOWED = new Set([
  'MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Apache-2.0', 'Unlicense', 'CC0-1.0', 'BlueOak-1.0.0',
  'Python-2.0', 'Zlib', 'CC-BY-4.0', 'MPL-2.0',
  'OFL-1.1', // fonts (Geist): the SIL Open Font License allows bundling with any software
])

/**
 * Reviewed exceptions: a dependency whose license is not on the list but is fine for how Dreamshift uses it. Each one
 * needs a reason. `name` is an exact name or a prefix ending in `*`.
 */
export const EXCEPTIONS = [
  {
    name: '@anthropic-ai/claude-agent-sdk*',
    license: ['Unknown', 'SEE LICENSE IN README.md'],
    reason: "Anthropic's Claude Agent SDK: proprietary, under Anthropic's Commercial Terms. Installed from npm by each user, not redistributed in this repository.",
  },
  {
    name: '@img/sharp-libvips-*',
    license: ['LGPL-3.0-or-later'],
    reason: 'libvips prebuilt binary for sharp (via baileys): LGPL, dynamically loaded, unmodified, installed from npm by each user.',
  },
  {
    name: 'libsignal',
    license: ['GPL-3.0'],
    reason: 'Signal protocol for the WhatsApp chat (baileys). GPL-3.0: installed from npm by each user, not bundled into a binary Dreamshift distributes. Decided: kept and named in the README (License).',
  },
]

/** True when an SPDX expression ("MIT", "(MPL-2.0 OR Apache-2.0)", "MIT AND Zlib") is allowed. */
export function allowedExpr(expr) {
  const tokens = String(expr || '').match(/\(|\)|[^\s()]+/g)
  if (!tokens) return false
  let i = 0
  const atom = () => {
    if (tokens[i] !== '(') return tokens[i] && tokens[i] !== ')' && tokens[i] !== 'OR' && tokens[i] !== 'AND' ? ALLOWED.has(tokens[i++]) : null
    i++
    const v = or()
    return v !== null && tokens[i++] === ')' ? v : null
  }
  const and = () => { let v = atom(); while (v !== null && tokens[i] === 'AND') { i++; const r = atom(); v = r === null ? null : v && r } return v }
  const or = () => { let v = and(); while (v !== null && tokens[i] === 'OR') { i++; const r = and(); v = r === null ? null : v || r } return v }
  const res = or()
  return res !== null && i === tokens.length ? res : false
}

const matches = (pattern, name) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern)

/**
 * Checks `pnpm licenses list --json` output (license → packages). Returns the problems and the exceptions that applied.
 */
export function check(byLicense) {
  const problems = []
  const excepted = []
  for (const [license, pkgs] of Object.entries(byLicense)) {
    for (const p of pkgs) {
      if (allowedExpr(license)) continue
      const ex = EXCEPTIONS.find((e) => matches(e.name, p.name) && e.license.includes(license))
      if (ex) excepted.push({ name: p.name, license, reason: ex.reason })
      else problems.push({ name: p.name, versions: p.versions, license })
    }
  }
  return { problems, excepted }
}

function list(kind) {
  const out = execFileSync('pnpm', ['licenses', 'list', '--json', kind], { encoding: 'utf8', maxBuffer: 64 << 20 })
  return out.trim() ? JSON.parse(out) : {}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let failed = false
  for (const kind of ['--prod', '--dev']) {
    const { problems, excepted } = check(list(kind))
    const what = kind === '--prod' ? 'production' : 'development'
    for (const e of excepted) console.log(`  note  ${e.name} (${e.license}, ${what}): ${e.reason}`)
    for (const p of problems) console.log(`  FAIL  ${p.name}@${(p.versions || []).join(',')}: ${p.license} (${what})`)
    if (problems.length) failed = true
  }
  if (failed) {
    console.log('\nLicenses not allowed. Replace the dependency, or (after a review) add an exception with its reason to scripts/licenses-check.mjs.')
    process.exit(1)
  }
  console.log('Licenses OK.')
}
