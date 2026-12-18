// Taskdesk setup relay (Cloudflare Worker). A new Taskdesk server set up without SSH (docs/deploy.md, "Without SSH")
// reports its install's progress and, at the end, an invite link for its first person. The person's desktop app or the
// website's /setup page reads it here. The report is sealed on the server with a key only the person's claim token holds
// (electron/setupclaim.cjs, scripts/server/setup-report.mjs), so the relay keeps nothing it can read:
//   - per setup: the token's id, the hash of a write secret (derived from the key), the newest sealed report, its
//     sequence number and two times. Deleted 48 hours after the first report, or on DELETE.
//   - per ended setup: its id and a time, 30 days (a tombstone: the id is never used again).
//   - counters for the limits, per network address (HMAC with the Worker secret IP_SALT), deleted within two hours.
// The id is the first 16 bytes of SHA-256(write secret), so every PUT and DELETE proves it knows the key behind the
// id: nobody can take an id before its server does.
// API (base /api/taskdesk-setup/v1):
//   PUT    /s/<id> {seq, sealed}  Authorization: Bearer <write>  → {ok}; 409 {seq} when seq does not grow; 410 ended
//   GET    /s/<id>                                               → {sealed, at}; 404 none (yet, or any more)
//   DELETE /s/<id>                Authorization: Bearer <write>  → {ok} (and the id's tombstone)
// Spec, limits and deploy: setup-relay/README.md.

const BASE = '/api/taskdesk-setup/v1';
export const MAX_BODY = 16 * 1024;
export const TTL_MS = 48 * 3600_000;
export const TOMBSTONE_MS = 30 * 24 * 3600_000;
export const LIMITS = { createPerHour: 20, putPerHour: 300, putPerSetupHour: 120, getPerMinute: 120 };
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const WRITE_RE = /^[A-Za-z0-9_-]{43}$/;
const SEALED_RE = /^[A-Za-z0-9_-]{40,16000}$/;
/**
 * Pages that may read a report from the browser (the website's /setup page). The desktop app asks without CORS. The
 * website moves to dreamshift.dev (taskdesk.dev then redirects there); the old origins stay for pages still open.
 */
export const DEFAULT_ORIGINS = 'https://dreamshift.dev,https://www.dreamshift.dev,https://taskdesk.dev,https://www.taskdesk.dev';

function corsHeaders(req, env) {
  const origin = req.headers.get('origin');
  if (!origin) return {};
  const allowed = String(env.ORIGINS || DEFAULT_ORIGINS).split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return {};
  // Pages only read; PUT and DELETE come from the server, never from a browser.
  return { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'GET', 'access-control-max-age': '86400', vary: 'origin' };
}
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

export async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function sameHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A PUT's body: a growing sequence number and the sealed report (base64url, at most 16 KB). */
export function checkPut(b) {
  if (!b || typeof b !== 'object') return { error: 'invalid' };
  if (!Number.isSafeInteger(b.seq) || b.seq < 1) return { error: 'invalid', field: 'seq' };
  if (typeof b.sealed !== 'string' || !SEALED_RE.test(b.sealed)) return { error: 'invalid', field: 'sealed' };
  return { seq: b.seq, sealed: b.sealed };
}

const bearer = (req) => {
  const m = /^Bearer ([A-Za-z0-9_-]+)$/.exec(req.headers.get('authorization') || '');
  return m && WRITE_RE.test(m[1]) ? m[1] : null;
};
/** The id that belongs to a write secret: base64url of the first 16 bytes of its SHA-256 (setupclaim.cjs idOf). */
export async function idOf(write) {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(write))).slice(0, 16);
  return btoa(String.fromCharCode(...d)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The network address as a key for the limits: an HMAC with the Worker secret IP_SALT (plain SHA-256 without it). */
async function ipKey(req, env) {
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  if (!env.IP_SALT) return (await sha256(ip)).slice(0, 32);
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.IP_SALT), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(ip)));
  return [...mac.slice(0, 16)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Counts one event in a bucket (D1) and says whether it is over the limit. */
async function over(db, key, limit, seconds) {
  const now = Math.floor(Date.now() / 1000);
  const bucket = Math.floor(now / seconds);
  const row = await db
    .prepare('INSERT INTO counts (k, n, until) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(`${key}:${seconds}:${bucket}`, (bucket + 2) * seconds)
    .first();
  return (row?.n ?? 0) > limit;
}

/**
 * Reads are frequent (a page polls every 3 s): Cloudflare's rate limiting binding, no database write per read. Without
 * the binding (a deploy that lacks it) the same limit counts in the database.
 */
async function readLimited(env, ip) {
  if (!env.READ_LIMIT?.limit) return over(env.DB, `get:${ip}`, LIMITS.getPerMinute, 60);
  const { success } = await env.READ_LIMIT.limit({ key: ip });
  return !success;
}

/** The id ended (deleted after the join, or over 48 hours): it is never used again. */
async function isGone(env, id) {
  const g = await env.DB.prepare('SELECT until FROM gone WHERE id = ?').bind(id).first();
  return Boolean(g && g.until > Date.now());
}
const bury = (env, id, now = Date.now()) => env.DB.prepare('INSERT INTO gone (id, until) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET until = excluded.until').bind(id, now + TOMBSTONE_MS);

async function row(env, id) {
  const r = await env.DB.prepare('SELECT id, write_hash, seq, sealed, created, at FROM setups WHERE id = ?').bind(id).first();
  if (r && r.created < Date.now() - TTL_MS) {
    await env.DB.batch([env.DB.prepare('DELETE FROM setups WHERE id = ?').bind(id), bury(env, id)]);
    return null;
  }
  return r;
}

async function put(req, env, id, cors) {
  const write = bearer(req);
  if (!write) return json(401, { ok: false, error: 'unauthorized' });
  if ((await idOf(write)) !== id) return json(403, { ok: false, error: 'forbidden' });
  const ip = await ipKey(req, env);
  if (await over(env.DB, `put:${ip}`, LIMITS.putPerHour, 3600)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '600' });
  if (await isGone(env, id)) return json(410, { ok: false, error: 'gone' });
  const text = await req.text();
  if (text.length > MAX_BODY) return json(413, { ok: false, error: 'too_large' });
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  const b = checkPut(body);
  if (b.error) return json(400, { ok: false, ...b });
  const hash = await sha256(write);
  const now = Date.now();
  const r = await row(env, id);
  if (!r) {
    if (await isGone(env, id)) return json(410, { ok: false, error: 'gone' });
    // A new setup: the first writer sets the write secret's hash.
    if (await over(env.DB, `new:${ip}`, LIMITS.createPerHour, 3600)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '3600' });
    const ins = await env.DB.prepare('INSERT INTO setups (id, write_hash, seq, sealed, created, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
      .bind(id, hash, b.seq, b.sealed, now, now)
      .run();
    if ((ins?.meta?.changes ?? ins?.changes ?? 1) === 0) return json(409, { ok: false, error: 'conflict' });
    return json(200, { ok: true });
  }
  if (!sameHex(r.write_hash, hash)) return json(403, { ok: false, error: 'forbidden' });
  if (await over(env.DB, `id:${id}`, LIMITS.putPerSetupHour, 3600)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '600' });
  if (b.seq <= r.seq) return json(409, { ok: false, error: 'stale', seq: r.seq });
  // Only a newer seq replaces the report (the WHERE keeps two writers in order).
  await env.DB.prepare('UPDATE setups SET seq = ?, sealed = ?, at = ? WHERE id = ? AND seq < ?').bind(b.seq, b.sealed, now, id, b.seq).run();
  return json(200, { ok: true });
}

async function get(req, env, id, cors) {
  if (await readLimited(env, await ipKey(req, env))) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '60', ...cors });
  const r = await row(env, id);
  if (!r) return json(404, { ok: false, error: 'not_found' }, cors);
  return json(200, { ok: true, sealed: r.sealed, at: r.at }, cors);
}

async function del(req, env, id, cors) {
  const write = bearer(req);
  if (!write) return json(401, { ok: false, error: 'unauthorized' });
  if ((await idOf(write)) !== id) return json(403, { ok: false, error: 'forbidden' });
  if (await over(env.DB, `put:${await ipKey(req, env)}`, LIMITS.putPerHour, 3600)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '600' });
  const r = await row(env, id);
  if (r && !sameHex(r.write_hash, await sha256(write))) return json(403, { ok: false, error: 'forbidden' });
  // The report goes, the id stays taken for 30 days (a later PUT under it gets 410).
  await env.DB.batch([env.DB.prepare('DELETE FROM setups WHERE id = ?').bind(id), bury(env, id)]);
  return json(200, { ok: true });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const cors = corsHeaders(req, env);
    if (url.pathname === BASE && req.method === 'GET') return json(200, { ok: true, service: 'taskdesk.setup-relay/1', paused: env.PAUSED === '1' }, cors);
    const m = url.pathname.startsWith(`${BASE}/s/`) ? url.pathname.slice(BASE.length + 3) : null;
    if (m === null) return json(404, { ok: false, error: 'not_found' }, cors);
    if (!ID_RE.test(m)) return json(400, { ok: false, error: 'invalid', field: 'id' }, cors);
    if (req.method === 'OPTIONS') return new Response(null, { status: Object.keys(cors).length ? 204 : 403, headers: cors });
    if (env.PAUSED === '1') return json(503, { ok: false, error: 'paused' }, { 'retry-after': '600', ...cors });
    try {
      if (req.method === 'GET') return await get(req, env, m, cors);
      if (req.method === 'DELETE') return await del(req, env, m, cors);
      if (req.method === 'PUT') {
        if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json(415, { ok: false, error: 'json_only' });
        if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json(413, { ok: false, error: 'too_large' });
        return await put(req, env, m, cors);
      }
    } catch (e) {
      console.error(`setup relay error: ${e instanceof Error ? e.name : 'unknown'}`); // never the request
      return json(500, { ok: false, error: 'internal' }, cors);
    }
    return json(405, { ok: false, error: 'method' }, cors);
  },
  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.batch([
      // Setups over 48 hours: a tombstone each, then away.
      env.DB.prepare('INSERT INTO gone (id, until) SELECT id, ? FROM setups WHERE created < ? ON CONFLICT(id) DO NOTHING').bind(now + TOMBSTONE_MS, now - TTL_MS),
      env.DB.prepare('DELETE FROM setups WHERE created < ?').bind(now - TTL_MS),
      env.DB.prepare('DELETE FROM gone WHERE until < ?').bind(now),
      env.DB.prepare('DELETE FROM counts WHERE until < ?').bind(Math.floor(now / 1000)),
    ]);
  },
};
