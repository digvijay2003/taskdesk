// Push to the Android app through Firebase Cloud Messaging (HTTP v1), next to APNs in push.ts. The key is a Google
// service account of the Firebase project (its JSON), from the environment like the APNs key, never from the repo:
//   TASKDESK_SECRET_FCM_KEY  the service account JSON, base64 in one line (server: /etc/taskdesk/env), or
//   TASKDESK_FCM_KEY_FILE    the JSON file
// The project id comes from the JSON. Every message is a data message: the app builds the notification itself
// (android/: DreamshiftMessaging.kt), so a question, a done card and a retraction carry the same fields as on the iPhone.
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import fs from 'node:fs';

export type FcmConfig = { projectId: string; email: string; key: KeyObject; tokenUri: string };

/** An FCM registration token: about 150-250 characters of [A-Za-z0-9_:-]. */
export const FCM_TOKEN_RE = /^[A-Za-z0-9_:-]{100,4096}$/;

export function fcmConfig(env: NodeJS.ProcessEnv = process.env): FcmConfig | null {
  let raw = env.TASKDESK_SECRET_FCM_KEY ?? env.TASKDESK_FCM_KEY ?? null;
  if (!raw && env.TASKDESK_FCM_KEY_FILE) {
    try {
      raw = fs.readFileSync(env.TASKDESK_FCM_KEY_FILE, 'utf8');
    } catch {
      raw = null;
    }
  }
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw.trim(), 'base64').toString('utf8');
    const j = JSON.parse(text) as { project_id?: string; client_email?: string; private_key?: string; token_uri?: string };
    if (!j.project_id || !j.client_email || !j.private_key) throw new Error('project_id, client_email or private_key missing');
    return { projectId: j.project_id, email: j.client_email, key: createPrivateKey(j.private_key.replace(/\\n/g, '\n')), tokenUri: j.token_uri || 'https://oauth2.googleapis.com/token' };
  } catch (e) {
    console.error(`[push] the FCM key cannot be read: ${(e as Error).message}`);
    return null;
  }
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** The signed JWT a service account swaps for an access token (RS256, one hour, the messaging scope). */
export function assertion(c: Pick<FcmConfig, 'email' | 'key' | 'tokenUri'>, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: c.email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: c.tokenUri, iat, exp: iat + 3600 }));
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), c.key);
  return `${head}.${claims}.${b64url(sig)}`;
}

let access: { token: string; until: number } | null = null;
async function accessToken(c: FcmConfig): Promise<string> {
  if (access && access.until > Date.now() + 60_000) return access.token;
  const r = await fetch(c.tokenUri, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: assertion(c) }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!r.ok || !j.access_token) throw new Error(`FCM token: ${r.status} ${j.error ?? ''}`.trim());
  access = { token: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return access.token;
}

/**
 * The data of an FCM message, made from the APNs payload push.ts builds (one payload, two transports): FCM data
 * values must be strings. `type` background (a retraction) has no title.
 */
export function fcmData(payload: Record<string, unknown>): Record<string, string> {
  const aps = (payload.aps ?? {}) as { alert?: { title?: string; body?: string; subtitle?: string }; badge?: number; category?: string; 'interruption-level'?: string; 'thread-id'?: string };
  const out: Record<string, string> = {};
  const put = (k: string, v: unknown) => {
    if (v === undefined || v === null || v === '') return;
    out[k] = Array.isArray(v) ? v.map(String).join(',') : String(v);
  };
  put('title', aps.alert?.title);
  put('body', aps.alert?.body);
  put('subtitle', aps.alert?.subtitle);
  put('badge', aps.badge);
  put('category', aps.category);
  put('thread', aps['thread-id']);
  if (aps['interruption-level'] === 'time-sensitive') out.urgent = '1';
  for (const [k, v] of Object.entries(payload)) if (k !== 'aps') put(k, v);
  return out;
}

export type FcmSent = { ok: boolean; gone: boolean; status: number; reason?: string };

/** Sends one data message. `gone`: the token is no longer valid (the app was removed): forget the device. */
export async function fcmSend(c: FcmConfig, token: string, data: Record<string, string>, collapseKey: string): Promise<FcmSent> {
  try {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(c.projectId)}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await accessToken(c)}`, 'content-type': 'application/json' },
      // High priority: a question should wake the phone like an APNs alert does. collapse_key: a newer message of the
      // same task replaces an undelivered older one.
      body: JSON.stringify({ message: { token, data, android: { priority: 'high', collapse_key: collapseKey.slice(0, 64), ttl: '86400s' } } }),
      signal: AbortSignal.timeout(15_000),
    });
    if (r.ok) return { ok: true, gone: false, status: r.status };
    const j = (await r.json().catch(() => ({}))) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } };
    const code = j.error?.details?.find((d) => d.errorCode)?.errorCode ?? j.error?.status;
    if (r.status === 401) access = null;
    return { ok: false, gone: code === 'UNREGISTERED' || (r.status === 400 && code === 'INVALID_ARGUMENT' && /token/i.test(j.error?.message ?? '')), status: r.status, reason: code };
  } catch (e) {
    return { ok: false, gone: false, status: 0, reason: (e as Error).message };
  }
}
