// Plugin connectors the kit already covers: a Claude Code plugin can bring its own MCP server (the Vercel plugin
// brings https://mcp.vercel.com as "plugin:vercel:vercel"). When one of your connectors already reaches that service
// (vercel-acme), the plugin's copy only asks for a second login in every session. The kit denies such a plugin
// server by name in ~/.claude/settings.json (deniedMcpServers, which Claude Code honours from user settings, also
// for plugin servers), so it survives plugin updates and reinstalls; the plugin's skills and agents stay. The names
// the kit denied are kept in plugin-mcp-denied.json, so they come back when the connector goes; denials of your own,
// of strict mode and of the MCP allowlist stay as they are. A plugin server counts as covered when its URL has the
// host of a connector's URL, or its name (or the plugin's) is the service of a connector ("vercel" for vercel or
// vercel-<account>). Keep a plugin's own server anyway: "keepPluginServers": ["plugin:vercel:vercel"] in config.json.
import fs from 'node:fs'
import path from 'node:path'
import { CONFIG_DIR, HOME, readJson, readJsonForWrite, writeJson } from './util.mjs'

const SETTINGS = path.join(HOME, '.claude', 'settings.json')
const INSTALLED = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json')
const OURS = path.join(CONFIG_DIR, 'plugin-mcp-denied.json')
const CONFIG = path.join(CONFIG_DIR, 'config.json')
const CONNECTORS = path.join(CONFIG_DIR, 'connectors.json')

const host = u => {
  try {
    return new URL(u).hostname.toLowerCase()
  } catch {
    return null
  }
}

/**
 * Whether a plugin ("name@marketplace") is installed, from Claude Code's own list (installed_plugins.json). Reading the
 * file is instant; `claude plugin install` is a network call of up to a minute, and setup runs on every update.
 * Installed but turned off counts too: the person's choice stays.
 */
export function pluginInstalled(id, { installed = INSTALLED } = {}) {
  const list = readJson(installed, null)?.plugins?.[id]
  return Array.isArray(list) && list.some(e => e?.installPath && fs.existsSync(e.installPath))
}

/** A plugin's MCP servers ({name: config}) from .mcp.json and .claude-plugin/plugin.json "mcpServers". */
export function serversOf(root) {
  const out = {}
  const take = v => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return
    Object.assign(out, v.mcpServers && typeof v.mcpServers === 'object' ? v.mcpServers : v)
  }
  const manifest = readJson(path.join(root, '.claude-plugin', 'plugin.json'), {})
  const m = manifest.mcpServers
  const files = typeof m === 'string' ? [m] : Array.isArray(m) ? m.filter(x => typeof x === 'string') : []
  if (m && typeof m === 'object' && !Array.isArray(m)) take(m)
  if (Array.isArray(m)) for (const x of m) if (typeof x === 'object') take(x)
  for (const f of ['.mcp.json', ...files]) take(readJson(path.resolve(root, f), null))
  return Object.fromEntries(Object.entries(out).filter(([, c]) => c && typeof c === 'object'))
}

/** The MCP servers of the enabled plugins: [{ id: "plugin:<plugin>:<server>", plugin, server, url }]. */
export function pluginServers({ installed = INSTALLED, settings = SETTINGS } = {}) {
  const enabled = readJson(settings, {}).enabledPlugins ?? {}
  const list = []
  for (const [key, installs] of Object.entries(readJson(installed, {}).plugins ?? {})) {
    if (enabled[key] === false) continue
    const plugin = key.split('@')[0]
    const roots = new Set((Array.isArray(installs) ? installs : []).map(i => i?.installPath).filter(p => p && fs.existsSync(p)))
    const seen = new Set()
    for (const root of roots) {
      for (const [server, c] of Object.entries(serversOf(root))) {
        const id = `plugin:${plugin}:${server}`
        if (seen.has(id)) continue
        seen.add(id)
        list.push({ id, plugin, server, url: c.url ?? null })
      }
    }
  }
  return list
}

/** The service a connector stands for: its recipe, else its name without the account (slack-acme → slack). */
const serviceOf = (name, c) => (c.recipe ?? (c.account && name.endsWith(`-${c.account}`) ? name.slice(0, -c.account.length - 1) : name)).toLowerCase()

/** The plugin servers your connectors already cover: [{ id, by }] (by = the connector), sorted by id. */
export function covered(plugins, connectors, keep = []) {
  const hosts = new Map()
  const services = new Map()
  for (const [name, c] of Object.entries(connectors ?? {})) {
    const h = host(c.url)
    if (h && !hosts.has(h)) hosts.set(h, name)
    const s = serviceOf(name, c)
    if (!services.has(s)) services.set(s, name)
  }
  const out = []
  for (const p of plugins) {
    if (keep.includes(p.id)) continue
    const h = host(p.url)
    const by = (h && hosts.get(h)) ?? services.get(p.server.toLowerCase()) ?? services.get(p.plugin.toLowerCase())
    if (by) out.push({ id: p.id, by })
  }
  return out.sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * Denies the plugin servers your connectors cover and lets the ones it denied before come back when they no longer
 * are. Returns one line per change ("- plugin:vercel:vercel (vercel-acme covers it)"), empty when nothing changed.
 */
export function applyPluginServers({ settings = SETTINGS, installed = INSTALLED, ours = OURS, config = CONFIG, connectors = CONNECTORS } = {}) {
  // A config.json that does not parse would lose the kept servers: it throws before settings.json is written.
  const keep = readJsonForWrite(config).keepPluginServers ?? []
  const want = covered(pluginServers({ installed, settings }), readJson(connectors, { connectors: {} }).connectors, Array.isArray(keep) ? keep : [])
  const prev = new Set(readJson(ours, { names: [] }).names ?? [])
  const s = readJsonForWrite(settings)
  const before = JSON.stringify(s.deniedMcpServers ?? null)
  const wanted = new Set(want.map(w => w.id))
  // Ours that are no longer covered go; everyone else's stay.
  const kept = (Array.isArray(s.deniedMcpServers) ? s.deniedMcpServers : []).filter(e => !(e?.serverName && prev.has(e.serverName) && !wanted.has(e.serverName)))
  const have = new Set(kept.map(e => e?.serverName).filter(Boolean))
  const added = want.filter(w => !have.has(w.id))
  const list = [...kept, ...added.map(w => ({ serverName: w.id }))]
  if (list.length) s.deniedMcpServers = list
  else delete s.deniedMcpServers
  if (JSON.stringify(s.deniedMcpServers ?? null) !== before) writeJson(settings, s, { mode: 0o644 })
  // Ours: what we added now plus what we had added before and still want (not entries the person made themselves).
  const names = want.map(w => w.id).filter(id => prev.has(id) || added.some(a => a.id === id))
  if (names.length || prev.size) writeJson(ours, { names, at: new Date().toISOString() })
  const lines = added.map(w => `- ${w.id} (plugin connector off: ${w.by} covers it)`)
  for (const n of prev) if (!wanted.has(n)) lines.push(`+ ${n} (plugin connector back on)`)
  return lines
}

/** Never lets a broken plugin file stop the command that called it. */
export function applyPluginServersQuietly(opts) {
  try {
    return applyPluginServers(opts)
  } catch (e) {
    return [`! plugin connectors not checked: ${e.message.split('\n')[0]}`]
  }
}
