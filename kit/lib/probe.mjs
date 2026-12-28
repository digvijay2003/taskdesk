// How a remote MCP server wants you to log in, read from its public OAuth metadata (RFC 9728 / 8414):
//   login    OAuth that lets a client register itself: a one-time browser login via /mcp just works
//   own-app  OAuth without self-registration: it needs an OAuth app of your own (client ID)
//   cimd     OAuth without registration and no console for an app: it takes a client metadata document (CIMD)
//   open     answers without any login
//   unknown  nothing readable (Claude Code will still try when you connect)

async function getJson(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { accept: 'application/json' } })
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}

/**
 * The sign-in servers a protected-resource document (RFC 9728) names, as absolute http(s) URLs: a malformed, relative
 * or non-http entry is skipped, so a valid one after it is still tried (#2763). None: the server's own origin. The one
 * reader of this field for the probe and the gateway.
 */
export function issuersOf(resource, origin) {
  const listed = Array.isArray(resource?.authorization_servers) ? resource.authorization_servers : []
  const ok = listed.filter(iss => {
    if (typeof iss !== 'string') return false
    try {
      const i = new URL(iss)
      return i.protocol === 'https:' || i.protocol === 'http:'
    } catch {
      return false
    }
  })
  return ok.length ? ok : [origin]
}

/** Where a sign-in server's metadata (RFC 8414 / OpenID) may be, most likely first. */
export function metadataUrls(issuer) {
  const i = new URL(issuer)
  const p = i.pathname.replace(/\/$/, '')
  const all = [
    `${i.origin}/.well-known/oauth-authorization-server${p}`,
    `${i.origin}${p}/.well-known/oauth-authorization-server`,
    `${i.origin}/.well-known/openid-configuration${p}`,
    `${i.origin}${p}/.well-known/openid-configuration`,
    `${i.origin}/.well-known/oauth-authorization-server`,
  ]
  return [...new Set(all)]
}

async function serverMetadata(issuer) {
  for (const t of metadataUrls(issuer)) {
    const m = await getJson(t)
    if (m?.authorization_endpoint || m?.token_endpoint) return m
  }
  return null
}

export async function loginMethod(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return 'unknown'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'unknown'
  // A server that answers without a sign-in is open, even when it also offers one (Context7, Exa): no login needed.
  if (await answersOpen(url)) return 'open'
  const path = u.pathname.replace(/\/$/, '')
  const resource =
    (await getJson(`${u.origin}/.well-known/oauth-protected-resource${path}`)) ?? (await getJson(`${u.origin}/.well-known/oauth-protected-resource`))
  for (const iss of issuersOf(resource, u.origin)) {
    const m = await serverMetadata(iss)
    if (m) {
      // DCR: a browser login just works. Without it the service may still take a client metadata document
      // (CIMD): the client id is then a public https address the person publishes (docs/connectors.md,
      // "Client metadata document"), so it is a login, not an OAuth app of your own.
      if (m.registration_endpoint) return 'login'
      if (m.client_id_metadata_document_supported === true) return 'cimd'
      return 'own-app'
    }
  }
  return 'unknown'
}

/** True when the server answers MCP's initialize without any sign-in. */
async function answersOpen(url) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'taskdesk', version: '1' } } }),
      signal: AbortSignal.timeout(8000),
      // A redirect (to a sign-in page) is not an answer.
      redirect: 'manual',
    })
    const type = res.headers.get('content-type') ?? ''
    await res.body?.cancel()
    return res.status === 200 && /application\/json|text\/event-stream/.test(type)
  } catch {
    return false
  }
}

export const LOGIN_TEXT = {
  login: 'browser login',
  'own-app': 'needs an OAuth app of your own',
  cimd: 'needs a client metadata document',
  open: 'no login',
  unknown: 'login unknown',
  key: 'key',
  local: 'local',
}
