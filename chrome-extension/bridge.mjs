// Taskdesk Chrome bridge (standalone server for manual use; Taskdesk itself embeds server/chromebridge.ts).
// Clients (chrome-devtools-mcp, puppeteer, cdp.mjs) speak normal CDP to 127.0.0.1:9333.
// The Chrome extension on the computer connects out to EXT_PORT with a token and emulates a browser-level CDP endpoint.
// Several clients (agents) can be connected at once; each gets its own client id (cid) and per-tab claims.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { WebSocketServer } from 'ws'

const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i

function sameSecret(a, b) {
  const ga = Buffer.from(String(a ?? ''))
  const gb = Buffer.from(String(b ?? ''))
  return ga.length === gb.length && gb.length > 0 && crypto.timingSafeEqual(ga, gb)
}

/** Rejects browser Origin headers (CSWSH/CSRF), non-loopback Host headers (DNS rebinding), and optional client token mismatch. */
export function clientAuthError(req, u, clientToken = '') {
  if (req.headers.origin !== undefined) return { status: 403, text: 'Forbidden' }
  const host = String(req.headers.host ?? '')
  if (host && !LOOPBACK_HOST.test(host)) return { status: 403, text: 'Forbidden' }
  if (clientToken) {
    const auth = String(req.headers.authorization ?? '')
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : ''
    const given = bearer || u.searchParams.get('token') || ''
    if (!sameSecret(given, clientToken)) return { status: 401, text: 'Unauthorized' }
  }
  return null
}

export function createBridge(opts = {}) {
  const CLIENT_PORT = opts.clientPort ?? Number(process.env.BRIDGE_CLIENT_PORT ?? 9333)
  const EXT_PORT = opts.extPort ?? Number(process.env.BRIDGE_EXT_PORT ?? 5710)
  const DIR = opts.dir ?? path.join(os.homedir(), '.config', 'taskdesk-chrome')
  let TOKEN = opts.token
  if (!TOKEN) {
    const TOKEN_FILE = path.join(DIR, 'token')
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
    if (!fs.existsSync(TOKEN_FILE)) fs.writeFileSync(TOKEN_FILE, crypto.randomBytes(24).toString('hex'), { mode: 0o600 })
    TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim()
  }
  const CLIENT_TOKEN = opts.clientToken ?? (process.env.BRIDGE_CLIENT_TOKEN ?? '')

  let ext = null // the extension's websocket
  let extInfo = { version: 'Chrome/unknown', userAgent: '', extensionVersion: '', tabCount: null }
  let extClaims = []
  const clients = new Map() // cid -> { ws, label }
  let nextCid = 1
  const log = opts.quiet ? () => {} : (...a) => console.log(new Date().toISOString(), ...a)
  const safeSend = (ws, payload) => {
    if (ws?.readyState === 1) ws.send(payload, (err) => { if (err) log('ws send error', err.message) })
  }

  // --- extension side ---------------------------------------------------------
  const PKG_NONCE = path.join(DIR, 'pkg-nonce'), PKG = path.join(DIR, 'pkg.tgz')
  const extServer = http.createServer((req, res) => {
    const m = req.url.match(/^\/pkg\/([0-9a-f]{32})$/)
    if (m && fs.existsSync(PKG_NONCE) && fs.readFileSync(PKG_NONCE, 'utf8').trim() === m[1] && fs.existsSync(PKG)) {
      fs.unlinkSync(PKG_NONCE); res.setHeader('content-type', 'application/gzip'); return res.end(fs.readFileSync(PKG))
    }
    res.writeHead(404).end()
  })
  extServer.on('error', (err) => log('extension server error', err.message))
  const extWss = new WebSocketServer({ noServer: true })
  extWss.on('error', (err) => log('extension wss error', err.message))
  extServer.on('upgrade', (req, sock, head) => {
    sock.on('error', () => {})
    let u
    try { u = new URL(req.url ?? '/', 'http://x') } catch {
      sock.write('HTTP/1.1 400 Bad Request\r\n\r\n'); return sock.destroy()
    }
    if ((u.pathname !== '/ext' && u.pathname !== '/chromebridge') || !sameSecret(u.searchParams.get('token') ?? '', TOKEN)) {
      sock.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); return sock.destroy()
    }
    extWss.handleUpgrade(req, sock, head, (ws) => onExt(ws))
  })
  function onExt(ws) {
    if (ext && ext.readyState === 1) ext.close(4000, 'replaced')
    ext = ws
    log('extension connected')
    ws.on('message', (data) => {
      let m; try { m = JSON.parse(data) } catch { return }
      if (m.ping) { safeSend(ws, JSON.stringify({ pong: 1 })); return }
      if (m.hello) { extInfo = { ...extInfo, ...m.hello }; return }
      if (typeof m.tabs === 'number') { extInfo.tabCount = m.tabs; return }
      if (Array.isArray(m.claims)) { extClaims = m.claims; return }
      if (m.cid != null) { safeSend(clients.get(m.cid)?.ws, JSON.stringify(strip(m))); return }
      if (m.broadcast) for (const c of clients.values()) safeSend(c.ws, JSON.stringify(strip(m)))
    })
    ws.on('error', (err) => log('extension ws error', err.message))
    ws.on('close', () => { if (ext === ws) { ext = null; extClaims = [] } log('extension disconnected') })
    ws.on('ping', () => ws.pong())
  }
  const strip = ({ cid, broadcast, ...rest }) => rest

  // --- client side ------------------------------------------------------------
  const clientServer = http.createServer((req, res) => {
    const j = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)) }
    let u
    try { u = new URL(req.url ?? '/', 'http://x') } catch { res.writeHead(400).end(); return }
    const err = clientAuthError(req, u, CLIENT_TOKEN)
    if (err) { res.writeHead(err.status).end(err.text); return }
    if (u.pathname === '/json/version') {
      if (!ext) { res.writeHead(503); return res.end('extension not connected') }
      const port = clientServer.address()?.port ?? CLIENT_PORT
      const q = CLIENT_TOKEN ? `?token=${encodeURIComponent(CLIENT_TOKEN)}` : ''
      return j({
        Browser: extInfo.version, 'Protocol-Version': '1.3', 'User-Agent': extInfo.userAgent,
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/relay${q}`,
      })
    }
    if (u.pathname === '/reload') {
      const ok = ext?.readyState === 1
      if (ok) safeSend(ext, JSON.stringify({ reload: true }))
      return j({ ok })
    }
    if (u.pathname === '/status') return j({ extension: Boolean(ext), clients: clients.size, tabCount: extInfo.tabCount, claims: extClaims })
    res.writeHead(404).end()
  })
  clientServer.on('error', (err) => log('client server error', err.message))
  const clientWss = new WebSocketServer({ noServer: true })
  clientWss.on('error', (err) => log('client wss error', err.message))
  clientServer.on('upgrade', (req, sock, head) => {
    sock.on('error', () => {})
    let u
    try { u = new URL(req.url ?? '/', 'http://x') } catch {
      sock.write('HTTP/1.1 400 Bad Request\r\n\r\n'); return sock.destroy()
    }
    if (u.pathname !== '/devtools/browser/relay') {
      sock.write('HTTP/1.1 404 Not Found\r\n\r\n'); return sock.destroy()
    }
    const err = clientAuthError(req, u, CLIENT_TOKEN)
    if (err) {
      sock.write(`HTTP/1.1 ${err.status} ${err.text}\r\n\r\n`); return sock.destroy()
    }
    clientWss.handleUpgrade(req, sock, head, (ws) => onClient(ws, u))
  })
  function onClient(ws, u) {
    const cid = nextCid++
    const label = u.searchParams.get('label') || u.searchParams.get('task') || `agent #${cid}`
    clients.set(cid, { ws, label })
    safeSend(ext, JSON.stringify({ cid, helloClient: { label } }))
    log('client', cid, 'connected', label)
    ws.on('message', (data) => {
      let m; try { m = JSON.parse(data) } catch { return }
      if (!ext || ext.readyState !== 1) return safeSend(ws, JSON.stringify({ id: m.id, error: { code: -32000, message: 'Chrome extension not connected' } }))
      safeSend(ext, JSON.stringify({ cid, label, ...m }))
    })
    ws.on('error', (err) => log('client ws error', cid, err.message))
    ws.on('close', () => {
      clients.delete(cid)
      safeSend(ext, JSON.stringify({ cid, clientGone: true }))
      log('client', cid, 'gone')
    })
  }

  return {
    extServer,
    clientServer,
    listen: () => Promise.all([
      new Promise((r) => extServer.listen(EXT_PORT, '127.0.0.1', () => { log('extension port', extServer.address().port); r() })),
      new Promise((r) => clientServer.listen(CLIENT_PORT, '127.0.0.1', () => { log('client port', clientServer.address().port); r() })),
    ]),
    close: () => {
      for (const c of clients.values()) c.ws.close()
      ext?.close()
      extWss.close()
      clientWss.close()
      extServer.close()
      clientServer.close()
    },
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  createBridge().listen()
}
