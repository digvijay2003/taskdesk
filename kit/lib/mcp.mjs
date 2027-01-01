// MCP allowlist (optional, per profile): a profile can say which MCP servers this Mac keeps, e.g. the
// coordinator preset in a private profile. profile.json: { "mcp": { "only": ["github-*", "linear", …] } }.
// Every MCP server registered in ~/.claude.json (the kit's connectors and others in user scope) that no
// active profile allows is denied by name in ~/.claude/settings.json (deniedMcpServers, which Claude
// Code honours from user settings), the same mechanism strict mode uses for claude.ai connectors. The
// names the kit denied are kept in mcp-denied.json, so they come back when the preset is left; denials
// of the user's own or of strict mode stay as they are. Built-in servers (Claude in Chrome, the desktop
// app's tools) are not in ~/.claude.json and are never touched. Without an "only" list nothing changes.
import path from 'node:path'
import { CONFIG_DIR, HOME, KIT, readJson, readJsonForWrite, writeJson } from './util.mjs'
import { profileJson } from './profiles.mjs'

const SETTINGS = path.join(HOME, '.claude', 'settings.json')
const CLAUDE_JSON = path.join(HOME, '.claude.json')
const OURS = path.join(CONFIG_DIR, 'mcp-denied.json')

const glob = p => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i')

/** The allow patterns of the active profiles, or null when none of them has an "only" list. */
export function allowlist(profiles) {
  let any = false
  const pats = []
  for (const p of profiles) {
    const only = profileJson(p).mcp?.only
    if (!Array.isArray(only)) continue
    any = true
    pats.push(...only)
  }
  return any ? [...new Set(pats)] : null
}

/** The server names to deny: registered ones that match no pattern (none when allow is null). */
export function toDeny(registered, allow) {
  if (!allow) return []
  const res = allow.map(glob)
  return registered.filter(n => !res.some(re => re.test(n))).sort()
}

export const registeredServers = () => Object.keys(readJson(CLAUDE_JSON, {}).mcpServers ?? {})

/** Applies the allowlist of the given profiles; returns a one-line summary. */
export function applyMcpAllowlist(profiles) {
  const allow = allowlist(profiles)
  const deny = toDeny(registeredServers(), allow)
  const s = readJsonForWrite(SETTINGS)
  const before = JSON.stringify(s.deniedMcpServers ?? null)
  const prev = new Set(readJson(OURS, { names: [] }).names)
  const others = (s.deniedMcpServers ?? []).filter(e => !(e.serverName && prev.has(e.serverName)))
  const have = new Set(others.map(e => e.serverName))
  const added = deny.filter(n => !have.has(n))
  const list = [...others, ...added.map(serverName => ({ serverName }))]
  if (list.length) s.deniedMcpServers = list
  else delete s.deniedMcpServers
  if (JSON.stringify(s.deniedMcpServers ?? null) !== before) writeJson(SETTINGS, s, { mode: 0o644 })
  writeJson(OURS, { names: added, allow, at: new Date().toISOString() })
  if (!allow) return prev.size ? `MCP allowlist off, ${prev.size} server(s) back on` : null
  return `MCP allowlist (${allow.join(', ')}): ${deny.length} of ${registeredServers().length} registered server(s) off${deny.length ? `: ${deny.join(', ')}` : ''}`
}

/** For doctor: registered servers, how many are denied, and the allowlist in force. */
export function mcpState() {
  const registered = registeredServers()
  const denied = new Set((readJson(SETTINGS, {}).deniedMcpServers ?? []).map(e => e.serverName))
  const off = registered.filter(n => denied.has(n))
  return { registered: registered.length, enabled: registered.length - off.length, off, allow: readJson(OURS, {}).allow ?? null }
}
