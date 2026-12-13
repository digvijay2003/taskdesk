// Helpers shared by the popup, the confirm page and the service worker. No remote code, no eval.

/**
 * A bridge address we accept: wss://<host>[:port]/chromebridge, ws:// only on this computer (a local dev server), or
 * the Taskdesk desktop app's relay ws://127.0.0.1:<port>/chromebridge/v2 (the Taskdesk network: challenge, no token on
 * the wire, isRelay).
 */
export function validServer(s) {
  const v = String(s || '').trim()
  return /^wss:\/\/[A-Za-z0-9.\-[\]:]+\/chromebridge$/.test(v) || /^ws:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?\/chromebridge$/.test(v) || isRelay(v)
}

/** The desktop app's relay (v2): the extension never sends its token there, it answers the server's challenge. */
export function isRelay(s) {
  return /^ws:\/\/127\.0\.0\.1:\d{4,5}\/chromebridge\/v2$/.test(String(s || '').trim())
}

/**
 * The answer to the server's challenge (server/chromebridge.ts bridgeProof): HMAC-SHA256 with the token over the nonce
 * and the address connected to, as hex. Bound to that address, so a program on another port cannot pass it on.
 */
export async function bridgeProof(token, nonce, hostPort) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(String(token)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`taskdesk-bridge-v2|${nonce}|${hostPort}`))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** The host a person recognizes (no scheme, no path). */
export function hostOf(server) {
  try { return new URL(String(server).replace(/^ws/, 'http')).host } catch { return '' }
}

/** Where the confirm page trades the code for a token: https://<host>/chromebridge/pair. */
export function pairUrl(server) {
  return String(server).replace(/^ws/, 'http') + '/pair'
}

/** Reads a pasted connect code `tdc1.<base64url {s, c}>`; null when it is not one. */
export function parseCode(text) {
  const m = /^tdc1\.([A-Za-z0-9_-]+)$/.exec(String(text || '').trim())
  if (!m) return null
  try {
    const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/')
    const j = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)))
    if (!validServer(j.s) || !/^[0-9a-f]{32}$/.test(String(j.c))) return null
    return { server: j.s, code: j.c }
  } catch { return null }
}

/** The server as host:port, the port always shown, so the person sees exactly which server asks. */
export function originOf(server) {
  try {
    const u = new URL(String(server).replace(/^ws/, 'http'))
    return `${u.hostname}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`
  } catch { return '' }
}

/** How long the confirm page keeps its Connect button off after it became visible (no fast-click into it). */
export const ARM_MS = 1000

/**
 * What the confirm page may show. It refuses inside a frame (a hostile page could lay it, invisible, over a button of
 * its own) and outside a tab of its own; `current` is the server this Chrome is connected to now ('' when none).
 */
export function confirmState({ framed, inTab, server, code, current }) {
  if (framed) return { state: 'framed' }
  if (!inTab) return { state: 'no-tab' }
  if (!validServer(server) || !/^[0-9a-f]{32}$/.test(String(code || ''))) return { state: 'bad' }
  const replaces = current && validServer(current) && originOf(current) !== originOf(server) ? originOf(current) : ''
  return replaces ? { state: 'replace', replaces } : { state: 'ask', replaces: '' }
}
