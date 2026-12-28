// Dreamshift Cloud's own OAuth clients (Google, Microsoft, Slack, …), one file per provider, outside the repository.
// docs/cloud-clients.md is the spec. In short: an OAuth client's credentials identify the developer who registered it
// and its providers' terms do not let other API clients use them (Google APIs terms 4(b)(1): "may not be embedded in
// open source projects"). So Dreamshift's own clients are never in this public repository and only Dreamshift Cloud
// servers have them: the operator installs them from the private repository dreamshiftdev/cloud into
// /etc/taskdesk/oauth/<provider>.json (TASKDESK_OAUTH_DIR overrides the folder). A self-hosted server, or one another
// company hosts, has no such files: there each person or admin brings a client of their own, as before.
// Off switches: TASKDESK_CLOUD_CLIENTS=off (all), TASKDESK_<PROVIDER>_CLIENT=off (one, e.g. TASKDESK_GOOGLE_CLIENT).
// The person's own client always wins over these; the callers decide that.
import fs from 'node:fs'
import path from 'node:path'

export const OAUTH_DIR = '/etc/taskdesk/oauth'

const off = (v) => String(v ?? '').trim().toLowerCase() === 'off'
const cache = new Map()

/** The folder of the operator's client files. */
export function oauthDir(env = process.env) {
  return env.TASKDESK_OAUTH_DIR?.trim() || OAUTH_DIR
}

/**
 * Dreamshift Cloud's client file of one provider (`google`, `microsoft`, …) as an object, or null: not a Dreamshift Cloud
 * server (no file), unreadable, or turned off. The shape is the provider's own (docs/cloud-clients.md); by
 * convention one key per kind of client: `phone` for the phone apps, `desktop` for an installed-app connector,
 * `web` for a server-side sign-in.
 */
export function cloudClient(provider, env = process.env) {
  if (!/^[a-z][a-z0-9-]*$/.test(provider)) return null
  if (off(env.TASKDESK_CLOUD_CLIENTS) || off(env[`TASKDESK_${provider.toUpperCase().replace(/-/g, '_')}_CLIENT`])) return null
  const file = path.join(oauthDir(env), `${provider}.json`)
  if (!cache.has(file)) {
    let v = null
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (j && typeof j === 'object' && !Array.isArray(j)) v = j
    } catch {}
    cache.set(file, v)
  }
  return cache.get(file)
}

/** The providers this server has Dreamshift Cloud clients for (sorted), e.g. for /api/setup. */
export function cloudProviders(env = process.env) {
  if (off(env.TASKDESK_CLOUD_CLIENTS)) return []
  let names = []
  try {
    names = fs.readdirSync(oauthDir(env)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
  } catch {}
  return names.filter((p) => cloudClient(p, env)).sort()
}
