// Dreamshift push relay (Cloudflare Worker). A self-hosted Dreamshift server has no Apple push key for the public iPhone
// app and no Firebase key for the public Android app, so it sends through here (server/pushrelay.ts). What the relay
// sees and keeps is the minimum to deliver:
//   - a phone's push token (APNs or FCM), its environment and the hash of a secret (one row per server that signed the
//     phone up, at most MAX_PER_TOKEN per token; deleted after 90 days without a send or when Apple or Google says the
//     token is gone),
//   - per send: the phone's handle, an encrypted blob only the phone can open (AES-256-GCM with a key the phone gave
//     its own server), the badge number and an opaque collapse id. Never a task, a question or a name.
// The notification Apple delivers always says "Dreamshift / A chat needs you"; the app's notification service extension
// (ios/DreamshiftNotify) replaces that with the decrypted text on the phone. Without the key nobody can put their own
// text on the screen. Android gets a data message only (no notification of Firebase's own): `e` = the blob; the app
// (android/: push/PushSeal.kt) opens it and shows the notification itself.
// Limits: 20 sign-ups per network address and hour, 200 sends per phone and hour, 2000 per day.
// API (JSON, POST): /api/taskdesk-push/v1/register {token, env?, platform?: 'fcm'} → {handle, secret}
//                   /api/taskdesk-push/v1/send {handle, secret, type, sealed?, badge?, collapse?, urgent?} → {ok}
//                   /api/taskdesk-push/v1/unregister {handle, secret} → {ok}
// Spec and deploy: push-relay/README.md.

const BASE = '/api/taskdesk-push/v1';
const MAX_BODY = 8 * 1024;
export const LIMITS = { registerPerHour: 20, sendPerHour: 200, sendPerDay: 2000 };
/** A phone may save several Dreamshift servers and each signs it up on its own: rows kept per push token. */
export const MAX_PER_TOKEN = 8;
/** Only a row unused for this long (30 days) may be cleared when a token is at MAX_PER_TOKEN. */
export const STALE_MS = 30 * 86400_000;
const HOSTS = { production: 'https://api.push.apple.com', development: 'https://api.sandbox.push.apple.com' };
const TOKEN_RE = /^[0-9a-f]{64,200}$/;
const FCM_TOKEN_RE = /^[A-Za-z0-9_:-]{100,4096}$/;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SEALED_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const COLLAPSE_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const GENERIC = { title: 'Dreamshift', body: 'A chat needs you' };

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

/** A sign-up: an APNs token (hex) and its environment, or an FCM registration token (`platform: 'fcm'`, case kept). */
export function checkRegister(b) {
  if (!b || typeof b !== 'object') return { error: 'invalid' };
  let replace;
  if (b.handle !== undefined || b.secret !== undefined) {
    if (typeof b.handle !== 'string' || !ID_RE.test(b.handle)) return { error: 'invalid', field: 'handle' };
    if (typeof b.secret !== 'string' || !ID_RE.test(b.secret)) return { error: 'invalid', field: 'secret' };
    replace = { handle: b.handle, secret: b.secret };
  }
  if (b.platform === 'fcm') {
    const token = typeof b.token === 'string' ? b.token : '';
    if (!FCM_TOKEN_RE.test(token)) return { error: 'invalid', field: 'token' };
    return { token, env: 'production', platform: 'fcm', ...replace };
  }
  const token = typeof b.token === 'string' ? b.token.toLowerCase() : '';
  if (!TOKEN_RE.test(token)) return { error: 'invalid', field: 'token' };
  const env = b.env === 'development' ? 'development' : 'production';
  return { token, env, platform: 'apns', ...replace };
}

/** A send: who (handle + secret) and what (type, the sealed blob, badge, collapse id, urgent). */
export function checkSend(b) {
  if (!b || typeof b !== 'object') return { error: 'invalid' };
  if (typeof b.handle !== 'string' || !ID_RE.test(b.handle)) return { error: 'invalid', field: 'handle' };
  if (typeof b.secret !== 'string' || !ID_RE.test(b.secret)) return { error: 'invalid', field: 'secret' };
  const type = ['alert', 'background', 'badge'].includes(b.type) ? b.type : null;
  if (!type) return { error: 'invalid', field: 'type' };
  let sealed;
  if (type !== 'badge') {
    if (typeof b.sealed !== 'string' || b.sealed.length > 3000 || b.sealed.length < 40 || !SEALED_RE.test(b.sealed)) return { error: 'invalid', field: 'sealed' };
    sealed = b.sealed;
  }
  let badge;
  if (b.badge !== undefined && b.badge !== null) {
    if (!Number.isInteger(b.badge) || b.badge < 0 || b.badge > 9999) return { error: 'invalid', field: 'badge' };
    badge = b.badge;
  }
  if (type === 'badge' && badge === undefined) return { error: 'invalid', field: 'badge' };
  let collapse;
  if (b.collapse !== undefined) {
    if (typeof b.collapse !== 'string' || !COLLAPSE_RE.test(b.collapse)) return { error: 'invalid', field: 'collapse' };
    collapse = b.collapse;
  }
  return { handle: b.handle, secret: b.secret, type, sealed, badge, collapse, urgent: b.urgent === true };
}

/** What goes to Apple: a fixed text the phone replaces, the blob, the badge. Nothing else from the sender. */
export function apnsPayload(s) {
  if (s.type === 'badge') return { aps: { badge: s.badge } };
  if (s.type === 'background') return { aps: { 'content-available': 1 }, e: s.sealed };
  const aps = { alert: { ...GENERIC }, sound: 'default', 'mutable-content': 1 };
  if (s.badge !== undefined) aps.badge = s.badge;
  if (s.urgent) aps['interruption-level'] = 'time-sensitive';
  return { aps, e: s.sealed };
}

export function apnsHeaders(s, topic) {
  const background = s.type === 'background';
  return {
    'apns-topic': topic,
    'apns-push-type': background ? 'background' : 'alert',
    'apns-priority': background ? '5' : '10',
    ...(!background && s.collapse ? { 'apns-collapse-id': s.collapse } : {}),
  };
}

/**
 * What goes to Firebase for an Android phone: a data message with the blob only (`e`), no `notification` block, so
 * Firebase shows nothing itself and the app builds the notification from what it opens. null: nothing to send (a
 * badge-only push: the Android app counts from the notifications it shows).
 */
export function fcmMessage(s, token) {
  if (s.type === 'badge') return null;
  return {
    message: {
      token,
      data: { e: s.sealed },
      // High priority wakes the phone like an APNs alert (a retraction too: the stale notification should go at once).
      android: { priority: 'high', ttl: '86400s', ...(s.collapse ? { collapse_key: s.collapse } : {}) },
    },
  };
}

// ---------- crypto helpers ----------

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomId = (bytes = 24) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
function sameHex(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

let jwt = null; // { token, at, kid }
async function providerToken(env) {
  if (jwt && jwt.kid === env.APNS_KEY_ID && Date.now() - jwt.at < 40 * 60_000) return jwt.token;
  const pem = atob(env.APNS_KEY.trim());
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const head = enc({ alg: 'ES256', kid: env.APNS_KEY_ID });
  const claims = enc({ iss: env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`${head}.${claims}`));
  jwt = { token: `${head}.${claims}.${b64url(sig)}`, at: Date.now(), kid: env.APNS_KEY_ID };
  return jwt.token;
}

// ---------- Firebase Cloud Messaging (HTTP v1, a service account's key: FCM_KEY) ----------

/** The service account (FCM_KEY: its JSON, base64 or plain). null: Android is not set up on this relay. */
export function fcmAccount(env) {
  const raw = env.FCM_KEY?.trim();
  if (!raw) return null;
  try {
    const j = JSON.parse(raw.startsWith('{') ? raw : atob(raw));
    if (!j.project_id || !j.client_email || !j.private_key) return null;
    return { project: j.project_id, email: j.client_email, pem: j.private_key, tokenUri: j.token_uri || 'https://oauth2.googleapis.com/token' };
  } catch {
    return null;
  }
}

let fcmAccess = null; // { token, until, email }
async function fcmToken(a) {
  if (fcmAccess && fcmAccess.email === a.email && fcmAccess.until > Date.now() + 60_000) return fcmAccess.token;
  const der = Uint8Array.from(atob(a.pem.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const iat = Math.floor(Date.now() / 1000);
  const head = enc({ alg: 'RS256', typ: 'JWT' });
  const claims = enc({ iss: a.email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: a.tokenUri, iat, exp: iat + 3600 });
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claims}`));
  const r = await fetch(a.tokenUri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64url(sig)}` }).toString(),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`fcm token ${r.status}`);
  fcmAccess = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000, email: a.email };
  return fcmAccess.token;
}

/** Sends to Google. `gone`: the token is no longer valid (the app was removed or its data cleared). */
async function toGoogle(env, token, s) {
  const msg = fcmMessage(s, token);
  if (!msg) return { status: 200 };
  const a = fcmAccount(env);
  if (!a) return { status: 503, reason: 'fcm_not_set_up' };
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(a.project)}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await fcmToken(a)}`, 'content-type': 'application/json' },
    body: JSON.stringify(msg),
  });
  if (r.ok) return { status: 200 };
  const j = await r.json().catch(() => ({}));
  const reason = j.error?.details?.find((d) => d.errorCode)?.errorCode ?? j.error?.status;
  if (r.status === 401) fcmAccess = null;
  const gone = reason === 'UNREGISTERED' || (r.status === 400 && reason === 'INVALID_ARGUMENT' && /token/i.test(j.error?.message ?? ''));
  return { status: r.status, reason, gone };
}

async function toApple(env, apnsEnv, token, s) {
  const r = await fetch(`${HOSTS[apnsEnv]}/3/device/${token}`, {
    method: 'POST',
    headers: { authorization: `bearer ${await providerToken(env)}`, ...apnsHeaders(s, env.TOPIC) },
    body: JSON.stringify(apnsPayload(s)),
  });
  let reason;
  if (r.status !== 200) {
    try {
      reason = (await r.json()).reason;
    } catch {
      reason = undefined;
    }
  }
  return { status: r.status, reason };
}

// ---------- limits ----------

/** Counts one event in a bucket and says whether it is over the limit. */
async function over(db, key, limit, seconds) {
  const now = Math.floor(Date.now() / 1000);
  const bucket = Math.floor(now / seconds);
  const row = await db
    .prepare('INSERT INTO counts (k, n, until) VALUES (?, 1, ?) ON CONFLICT(k) DO UPDATE SET n = n + 1 RETURNING n')
    .bind(`${key}:${seconds}:${bucket}`, (bucket + 2) * seconds)
    .first();
  return (row?.n ?? 0) > limit;
}

// ---------- routes ----------

async function register(req, env) {
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  // Only a hash of the address, and only in the hourly counter.
  if (await over(env.DB, `ip:${(await sha256(ip)).slice(0, 32)}`, LIMITS.registerPerHour, 3600)) return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '3600' });
  const b = checkRegister(await req.json().catch(() => null));
  if (b.error) return json(400, { ok: false, ...b });
  if (b.platform === 'fcm' && !fcmAccount(env)) return json(501, { ok: false, error: 'platform_not_supported' });
  const handle = randomId(18);
  const secret = randomId(24);
  const now = Date.now();
  // Authenticated rotation: a server holding its own handle + secret for this token replaces its own row.
  if (b.handle && b.secret) {
    const existing = await device(env, b.handle, b.secret);
    if (!existing || existing.token !== b.token) return json(401, { ok: false, error: 'unknown' });
    await env.DB.batch([
      env.DB.prepare('DELETE FROM devices WHERE handle = ?').bind(existing.handle),
      env.DB.prepare('INSERT INTO devices (handle, token, env, platform, secret_hash, created, last) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(handle, b.token, b.env, b.platform, await sha256(secret), now, now),
    ]);
    return json(200, { ok: true, handle, secret });
  }
  // One row per sign-up: a phone with several Dreamshift servers is signed up by each of them (its own handle and
  // secret), and the other servers' handles keep working. Never let an unauthenticated sign-up evict another server's
  // active row: only rows unused for STALE_MS (30 days) may be cleared at MAX_PER_TOKEN, otherwise refuse with 429.
  const countRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE token = ?').bind(b.token).first();
  if ((countRow?.n ?? 0) >= MAX_PER_TOKEN) {
    await env.DB.prepare('DELETE FROM devices WHERE handle IN (SELECT handle FROM devices WHERE token = ? AND last < ? ORDER BY last ASC, created ASC LIMIT 1)').bind(b.token, now - STALE_MS).run();
    const after = await env.DB.prepare('SELECT COUNT(*) AS n FROM devices WHERE token = ?').bind(b.token).first();
    if ((after?.n ?? 0) >= MAX_PER_TOKEN) return json(429, { ok: false, error: 'too_many_registrations' });
  }
  await env.DB.prepare('INSERT INTO devices (handle, token, env, platform, secret_hash, created, last) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(handle, b.token, b.env, b.platform, await sha256(secret), now, now).run();
  return json(200, { ok: true, handle, secret });
}

async function device(env, handle, secret) {
  const row = await env.DB.prepare('SELECT handle, token, env, platform, secret_hash FROM devices WHERE handle = ?').bind(handle).first();
  if (!row || !sameHex(row.secret_hash, await sha256(secret))) return null;
  return row;
}

async function send(req, env) {
  const s = checkSend(await req.json().catch(() => null));
  if (s.error) return json(400, { ok: false, ...s });
  const row = await device(env, s.handle, s.secret);
  if (!row) return json(401, { ok: false, error: 'unknown' });
  if ((await over(env.DB, `h:${s.handle}`, LIMITS.sendPerHour, 3600)) || (await over(env.DB, `h:${s.handle}`, LIMITS.sendPerDay, 86400))) {
    return json(429, { ok: false, error: 'rate_limited' }, { 'retry-after': '600' });
  }
  if (row.platform === 'fcm') return sendAndroid(env, row, s);
  let r = await toApple(env, row.env, row.token, s);
  if (r.status === 400 && r.reason === 'BadDeviceToken') {
    // A development build's token tried on production (or back): once in the other environment.
    const other = row.env === 'production' ? 'development' : 'production';
    const again = await toApple(env, other, row.token, s);
    if (again.status === 200) await env.DB.prepare('UPDATE devices SET env = ? WHERE handle = ?').bind(other, s.handle).run();
    r = again;
  }
  if (r.status === 200) {
    await env.DB.prepare('UPDATE devices SET last = ? WHERE handle = ?').bind(Date.now(), s.handle).run();
    return json(200, { ok: true });
  }
  if (r.status === 410 || (r.status === 400 && (r.reason === 'BadDeviceToken' || r.reason === 'DeviceTokenNotForTopic'))) {
    await env.DB.prepare('DELETE FROM devices WHERE handle = ?').bind(s.handle).run();
    return json(410, { ok: false, error: 'gone', reason: r.reason ?? 'Unregistered' });
  }
  if (r.status === 429 || r.status >= 500) return json(503, { ok: false, error: 'apple_unavailable', reason: r.reason }, { 'retry-after': '60' });
  return json(502, { ok: false, error: 'apple_refused', reason: r.reason ?? String(r.status) });
}

async function sendAndroid(env, row, s) {
  const r = await toGoogle(env, row.token, s);
  if (r.status === 200) {
    await env.DB.prepare('UPDATE devices SET last = ? WHERE handle = ?').bind(Date.now(), s.handle).run();
    return json(200, { ok: true });
  }
  if (r.gone || r.status === 404) {
    await env.DB.prepare('DELETE FROM devices WHERE handle = ?').bind(s.handle).run();
    return json(410, { ok: false, error: 'gone', reason: r.reason ?? 'UNREGISTERED' });
  }
  if (r.status === 429 || r.status >= 500) return json(503, { ok: false, error: 'google_unavailable', reason: r.reason }, { 'retry-after': '60' });
  return json(502, { ok: false, error: 'google_refused', reason: r.reason ?? String(r.status) });
}

async function unregister(req, env) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b.handle !== 'string' || typeof b.secret !== 'string' || !ID_RE.test(b.handle) || !ID_RE.test(b.secret)) return json(400, { ok: false, error: 'invalid' });
  const row = await device(env, b.handle, b.secret);
  if (row) await env.DB.prepare('DELETE FROM devices WHERE handle = ?').bind(b.handle).run();
  return json(200, { ok: true });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // What the relay can reach: the iPhone app's bundle id (topic) and the Android app's Firebase project (fcm).
    if (url.pathname === BASE && req.method === 'GET') return json(200, { ok: true, service: 'taskdesk.push-relay/1', topic: env.TOPIC, fcm: fcmAccount(env)?.project ?? null, paused: env.PAUSED === '1' });
    if (req.method !== 'POST') return json(405, { ok: false, error: 'method' });
    if (!(req.headers.get('content-type') ?? '').includes('application/json')) return json(415, { ok: false, error: 'json_only' });
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return json(413, { ok: false, error: 'too_large' });
    if (env.PAUSED === '1') return json(503, { ok: false, error: 'paused' }, { 'retry-after': '600' });
    try {
      if (url.pathname === `${BASE}/register`) return await register(req, env);
      if (url.pathname === `${BASE}/send`) return await send(req, env);
      if (url.pathname === `${BASE}/unregister`) return await unregister(req, env);
    } catch (e) {
      console.error(`relay error: ${e instanceof Error ? e.name : 'unknown'}`); // never the request
      return json(500, { ok: false, error: 'internal' });
    }
    return json(404, { ok: false, error: 'not_found' });
  },
  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM devices WHERE last < ?').bind(now - 90 * 86400_000),
      env.DB.prepare('DELETE FROM counts WHERE until < ?').bind(Math.floor(now / 1000)),
    ]);
  },
};
