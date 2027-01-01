// Earlier auto-compaction (optional, per profile): profile.json { "autoCompact": { "pct": 55 } } makes
// setup write CLAUDE_AUTOCOMPACT_PCT_OVERRIDE into the env block of ~/.claude/settings.json, so Claude
// Code compacts at that share of the auto-compact window instead of near its end. "window" (tokens, e.g.
// 400000) also sets the documented autoCompactWindow key for every model (a per-model window from
// /autocompact still wins). With several profiles the lowest pct and window apply. Values the kit wrote
// are remembered in autocompact.json and taken out again when no active profile asks for them; values
// the user set by hand stay.
// Known limits (docs/token-budget.md): the variable can only lower the threshold, it applies only where
// Claude Code compacts before the model's limit, and public reports say some setups ignore it in the
// settings env block; `taskdesk doctor` checks recent sessions for that.
import path from 'node:path'
import { CONFIG_DIR, HOME, KIT, readJson, readJsonForWrite, writeJson } from './util.mjs'
import { profileJson } from './profiles.mjs'

const SETTINGS = path.join(HOME, '.claude', 'settings.json')
const OURS = path.join(CONFIG_DIR, 'autocompact.json')
export const PCT_VAR = 'CLAUDE_AUTOCOMPACT_PCT_OVERRIDE'

/** { pct, window } wanted by the active profiles (either may be undefined). */
export function wantedAutoCompact(profiles) {
  let pct
  let window
  for (const p of profiles) {
    const a = profileJson(p).autoCompact
    if (!a) continue
    if (Number.isFinite(a.pct) && a.pct >= 1 && a.pct <= 100) pct = Math.min(pct ?? 100, a.pct)
    if (Number.isInteger(a.window) && a.window >= 100000 && a.window <= 1000000) window = Math.min(window ?? 1e9, a.window)
  }
  return { pct, window }
}

/** Applies it; returns a summary line or null when nothing is asked for and nothing was ours. */
export function applyAutoCompact(profiles) {
  const { pct, window } = wantedAutoCompact(profiles)
  const s = readJsonForWrite(SETTINGS)
  const before = JSON.stringify(s)
  const ours = readJson(OURS, {})
  s.env ??= {}
  // Take out what we wrote before, if it is still our value.
  if (ours.pct !== undefined && s.env[PCT_VAR] === String(ours.pct)) delete s.env[PCT_VAR]
  if (ours.window !== undefined && s.autoCompactWindow === ours.window) delete s.autoCompactWindow
  const now = {}
  if (pct !== undefined && s.env[PCT_VAR] === undefined) s.env[PCT_VAR] = String((now.pct = pct))
  if (window !== undefined && s.autoCompactWindow === undefined) s.autoCompactWindow = now.window = window
  if (!Object.keys(s.env).length) delete s.env
  if (JSON.stringify(s) !== before) writeJson(SETTINGS, s, { mode: 0o644 })
  if (now.pct !== undefined || now.window !== undefined) now.at = ours.pct === now.pct && ours.window === now.window && ours.at ? ours.at : new Date().toISOString()
  writeJson(OURS, now)
  if (pct === undefined && window === undefined) return ours.pct !== undefined || ours.window !== undefined ? 'earlier auto-compact off' : null
  const kept = (pct !== undefined && now.pct === undefined) || (window !== undefined && now.window === undefined)
  return `auto-compact at ${pct ?? 'default'}%${window ? ` of ${window} tokens` : ' of the auto-compact window'}${kept ? ' (own value in settings.json kept)' : ''}`
}

export const autoCompactState = () => {
  const s = readJson(SETTINGS, {})
  return { pct: s.env?.[PCT_VAR], window: s.autoCompactWindow, ours: readJson(OURS, {}) }
}
