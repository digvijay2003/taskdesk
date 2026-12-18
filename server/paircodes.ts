// Phone codes to type by hand (web/paircode.ts has the shared rules, docs/phone-setup.md "Type the code"). Add phone
// (POST /api/mesh/join kind phone, the person's own click) makes the invite link and, while the server's own sign-in
// address listens and was reached from outside (signinreturn.ts), a short code for it; the phone app asks that public
// address for the link behind the code (GET /pair/<code>) and pairs with it as if it had scanned the QR code.
//
// The link is as strong as the QR code (a one-time network key and the phone token), so the code is guarded:
// - 60 random bits, kept only in memory (a restart drops every code), valid at most as long as the link (30 minutes);
// - used once, and gone once its network key was used (the QR code was scanned: `keyUsed`, checked before every
//   answer), when the same person makes a new phone code (one open code per person) and when the box or dialog that
//   shows it closes (DELETE /api/mesh/join);
// - at most 10 wrong tries per address (IPv6 per /64) in 10 minutes. With 60 bits and that limit, guessing an open
//   code is out of reach; there is no low limit for all addresses together, so nobody can lock typed codes for others.
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { formatCode, makeCode, normalizeCode } from '../web/paircode.ts';

type Entry = { link: string; until: number; owner: string; keyId: string | null };
const codes = new Map<string, Entry>();
/** One open code per person (S3), so this only stops a flood of people at once. */
const MAX_CODES = 1000;

const WINDOW_MS = 10 * 60_000;
const PER_ADDRESS = 10;
/** Addresses with wrong tries kept at most; above it the oldest go first. */
const MAX_ADDRESSES = 50_000;
const wrong = new Map<string, { start: number; n: number }>();

/** Who counts as one asker: an IPv4 address, or an IPv6 /64 (one home or phone network gets a whole /64). */
export function askerKey(ip: string): string {
  const a = ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '');
  if (net.isIPv4(a) || !net.isIPv6(a)) return a;
  const [head, tail = ''] = a.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const full = a.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return `${full.slice(0, 4).map((x) => (parseInt(x, 16) || 0).toString(16)).join(':')}::/64`;
}

function sweep(now: number) {
  for (const [k, v] of codes) if (v.until <= now) codes.delete(k);
  // Insertion order is the order the windows started: the oldest go first.
  for (const [k, v] of wrong) {
    if (now - v.start < WINDOW_MS && wrong.size <= MAX_ADDRESSES) break;
    wrong.delete(k);
  }
}

/** Drops every open code of `owner` (a new code, or the box that showed it closed). */
export function dropPairCodes(owner: string): void {
  for (const [k, v] of codes) if (v.owner === owner) codes.delete(k);
}

/** A code for `link` until `until` (ms), shown as ABCD-EFGH-JKMN, for `owner` (their older code goes); `keyId`: the
 *  link's one-time network key. Null when too many codes are open. */
export function makePairCode(link: string, until: number, owner: string, keyId: string | null, now = Date.now()): string | null {
  sweep(now);
  dropPairCodes(owner);
  if (codes.size >= MAX_CODES) return null;
  let code = makeCode((n) => randomBytes(n));
  while (codes.has(code)) code = makeCode((n) => randomBytes(n));
  codes.set(code, { link, until, owner, keyId });
  return formatCode(code);
}

export type PairAnswer = { ok: true; link: string } | { ok: false; status: number; error: string; retryAfter?: number };

const TOO_MANY = 'Too many wrong codes. Wait 10 minutes, then try again.';
const WRONG = 'This code is wrong, used or expired. Make a new one on the computer: Settings › Environments › Dreamshift network › Add phone.';

/** The link behind a typed code (once), or why not. `ip`: the asking address, for the limit; `used`: whether a
 *  network key was used already (mesh.ts keyUsed). */
export async function takePairCode(typed: string, ip: string, used: (keyId: string) => Promise<boolean>, now = Date.now()): Promise<PairAnswer> {
  sweep(now);
  const who = askerKey(ip);
  const mine = wrong.get(who);
  if (mine && mine.n >= PER_ADDRESS) return { ok: false, status: 429, error: TOO_MANY, retryAfter: Math.max(1, Math.ceil((mine.start + WINDOW_MS - now) / 1000)) };
  const code = normalizeCode(typed);
  const hit = code ? codes.get(code) : undefined;
  if (code && hit && hit.until > now) {
    codes.delete(code);
    // The QR code was scanned (or the key used another way): the typed code is gone with it.
    if (hit.keyId && (await used(hit.keyId))) return { ok: false, status: 404, error: WRONG };
    return { ok: true, link: hit.link };
  }
  if (mine) mine.n++;
  else wrong.set(who, { start: now, n: 1 });
  return { ok: false, status: 404, error: WRONG };
}

/** For tests. */
export function resetPairCodes() {
  codes.clear();
  wrong.clear();
}
export const pairCodeCount = () => codes.size;
export const wrongAddressCount = () => wrong.size;
