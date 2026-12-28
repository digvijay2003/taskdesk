// "Connect from my phone" (docs/mesh.md, "A computer from the phone"): a desktop app that is on no server yet shows a
// QR code with a claim token (the relay id and its write secret, the tdc1_<id>_<key> format of a setup without SSH,
// electron/setupclaim.cjs) and the public half of an X25519 key pair it keeps in memory (electron/phonejoin.cjs). The
// person scans it with the phone app, which already is on the person's server; the phone sends both here (POST
// /api/mesh/join {kind: "desktop", claim, key}), and this server makes a one-time desktop invite link for the person
// (mesh.ts joinCode, which refuses agents) and puts it on the setup relay (setup-relay/), sealed to that public key.
// Someone who saw the QR code knows the relay entry and could write one of their own, but cannot read the invite: only
// the desktop app that holds the private key can. It asks once (naming the server) and joins. The phone never sees
// the invite link, and the relay never sees anything it can read. Tested in phonejoin.test.ts.
import crypto from 'node:crypto';

// The claim token's keys (setup-relay/README.md, "End to end encrypted"; electron/setupclaim.cjs): HKDF-SHA256 with
// salt "taskdesk-setup/v1", info "write" (the relay's bearer secret; its hash names the relay id). The invite itself
// is not sealed with the token's key (it is in the QR code) but to the desktop's X25519 key (`sealTo`).
const AAD = 'taskdesk-setup/v1';
export const RELAY = 'https://setup-relay.taskdesk.dev/api/taskdesk-setup/v1';
const TOKEN_RE = /^tdc1_([A-Za-z0-9_-]{22})_([A-Za-z0-9_-]{43})$/;

export function deriveKeys(key: Buffer): { write: string } {
  return { write: Buffer.from(crypto.hkdfSync('sha256', key, Buffer.from(AAD), Buffer.from('write'), 32)).toString('base64url') };
}
const idOf = (write: string) => crypto.createHash('sha256').update(write, 'utf8').digest().subarray(0, 16).toString('base64url');

/** The id and key of a claim token; null when the text is not one or its id does not belong to its key. */
export function parseClaim(text: unknown): { id: string; key: Buffer } | null {
  const m = TOKEN_RE.exec(String(text ?? '').trim());
  if (!m) return null;
  const key = Buffer.from(m[2], 'base64url');
  if (key.length !== 32 || idOf(deriveKeys(key).write) !== m[1]) return null;
  return { id: m[1], key };
}

/** The sealing both sides share (electron/phonejoin.cjs `openPair`): its HKDF salt and, with the relay id, the AAD. */
const PAIR = 'taskdesk-pair/v1';
const PUB_RE = /^[A-Za-z0-9_-]{43}$/;

/** The desktop's X25519 public key from the QR code (base64url, 32 bytes), or null. */
export function parsePub(text: unknown): crypto.KeyObject | null {
  const x = String(text ?? '').trim();
  if (!PUB_RE.test(x) || Buffer.from(x, 'base64url').length !== 32) return null;
  try {
    return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
  } catch {
    return null;
  }
}

const pairKey = (shared: Buffer, id: string, pub: string, eph: string) => Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.from(PAIR), Buffer.from(`${id}|${pub}|${eph}`), 32));

/** `state` sealed to the desktop's key: base64url(an ephemeral public key 32 ‖ nonce 12 ‖ AES-256-GCM ciphertext ‖ tag 16). */
export function sealTo(state: unknown, pub: string, id: string): string {
  const to = parsePub(pub);
  if (!to) throw new Error('bad key');
  const e = crypto.generateKeyPairSync('x25519');
  const eph = String(e.publicKey.export({ format: 'jwk' }).x);
  const shared = crypto.diffieHellman({ privateKey: e.privateKey, publicKey: to });
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', pairKey(shared, id, pub.trim(), eph), nonce);
  c.setAAD(Buffer.from(`${PAIR}|${id}`));
  const ct = Buffer.concat([c.update(JSON.stringify(state), 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from(eph, 'base64url'), nonce, ct, c.getAuthTag()]).toString('base64url');
}

/** The link inside the desktop's QR code: taskdesk://add-computer?c=<token>&k=<public key>&name=<the computer's name>. */
export const ADD_COMPUTER = 'taskdesk://add-computer';

/** The relay to use: TASKDESK_SETUP_RELAY (https, or plain http on this machine), "off" for none. */
export function relayOf(env: NodeJS.ProcessEnv = process.env): string | null {
  const r = (env.TASKDESK_SETUP_RELAY || RELAY).trim().replace(/\/+$/, '');
  if (r === 'off') return null;
  return /^https:\/\/[^/\s]+(\/\S*)?$/i.test(r) || /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/\S*)?$/i.test(r) ? r : null;
}

/** What the desktop opens (electron/phonejoin.cjs `readPair`): the invite link, until when it works, the server. */
export function pairState(id: string, code: string, until: number, control: string, now = Date.now()) {
  return { v: 1, kind: 'pair', id, seq: now, at: now, join: { code, until }, server: { control } };
}

export type SendResult = { ok: true } | { ok: false; status: number; error: string };

/**
 * Seal `code` to the desktop's key and PUT it to the relay under the claim's id. A claim or key that does not parse is
 * the caller's mistake (400); a relay that is off or does not take it is 502/503.
 */
export async function sendToClaim(claim: string, pub: string, code: string, until: number, control: string, deps: { fetch?: typeof fetch; env?: NodeJS.ProcessEnv; now?: number } = {}): Promise<SendResult> {
  const c = parseClaim(claim);
  if (!c || !parsePub(pub)) return { ok: false, status: 400, error: BAD_CODE };
  const relay = relayOf(deps.env);
  if (!relay) return { ok: false, status: 503, error: 'This server has the setup relay turned off (TASKDESK_SETUP_RELAY), so it cannot send the invite to the computer. Use an invite link instead.' };
  const keys = deriveKeys(c.key);
  const state = pairState(c.id, code, until, control, deps.now ?? Date.now());
  try {
    const r = await (deps.fetch ?? fetch)(`${relay}/s/${c.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${keys.write}` },
      body: JSON.stringify({ seq: state.seq, sealed: sealTo(state, pub, c.id) }),
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 410) return { ok: false, status: 410, error: 'That QR code was already used or ran out. Show a new one on the computer and scan it again.' };
    if (r.status === 409) return { ok: false, status: 409, error: 'That QR code already got an invite. Show a new one on the computer and scan it again.' };
    if (!r.ok) return { ok: false, status: 502, error: `The setup relay answered ${r.status}. Try again.` };
    return { ok: true };
  } catch {
    return { ok: false, status: 502, error: 'This server cannot reach the setup relay right now. Try again.' };
  }
}

/** A QR code that is not a desktop app's "Connect from my phone" code (the route and sendToClaim). */
export const BAD_CODE = 'That QR code is not from the Dreamshift desktop app. Scan the code on the computer again.';
