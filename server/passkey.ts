// Passkeys in the server browser, confirmed on the person's Mac (the pure parts: the scripts and the checks).
//
// Chrome on the server has no passkeys of its own (no Touch ID, no iCloud Keychain, no Bluetooth for a phone), and its
// own passkey dialog is browser UI the live view never shows: a site's "Sign in with passkey" just hung. Now:
//   1. PAGE_SCRIPT runs in every page of the server browser (passkeyrelay.ts). navigator.credentials.get / create
//      with a publicKey hand the request to Dreamshift through a CDP binding instead of Chrome's dialog.
//   2. Dreamshift sends it over the Mac channel. The Mac opens a tab of the same site (origin) in its Dreamshift Chrome
//      and makes the same call there (macScript): macOS shows its passkey sheet (Touch ID, iCloud Keychain, the iPhone).
//   3. The answer goes back and the page gets a credential object as if Chrome had made it.
// The site sees one ordinary passkey sign-in: the challenge is the server page's, the origin is the same site, the
// signature comes from the person's own authenticator. Nothing is stored anywhere on the way.
// Conditional requests (passkey autofill in a sign-in field) stay with the browser: they would wake the Mac on every
// sign-in page.

export const BINDING = '__dreamshiftPasskey';
export const DONE = '__dreamshiftPasskeyDone';

/** Buffers ⇄ {$b: base64url}, both in the page and on the Mac. A plain function source, used in both scripts. */
const CODEC = `
const toB64 = (buf) => {
  const u = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
};
const fromB64 = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u.buffer;
};
const enc = (v) => {
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) return { $b: toB64(v) };
  if (Array.isArray(v)) return v.map(enc);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) if (typeof v[k] !== 'function' && v[k] !== undefined) o[k] = enc(v[k]);
    return o;
  }
  return v;
};
const dec = (v) => {
  if (Array.isArray(v)) return v.map(dec);
  if (v && typeof v === 'object') {
    if (typeof v.$b === 'string' && Object.keys(v).length === 1) return fromB64(v.$b);
    const o = {};
    for (const k of Object.keys(v)) o[k] = dec(v[k]);
    return o;
  }
  return v;
};
`;

/**
 * Runs in every frame of the server browser before the page's own scripts. Keeps the browser's own calls for
 * everything that is not a modal passkey request.
 */
export const PAGE_SCRIPT = `(() => {
  if (globalThis[${JSON.stringify(DONE)}] || !globalThis.navigator || !navigator.credentials) return;
  // Dreamshift adds the binding again after each navigation, maybe after this script ran: looked up at each call.
  const send = (text) => globalThis[${JSON.stringify(BINDING)}](text);
  const linked = () => typeof globalThis[${JSON.stringify(BINDING)}] === 'function';
  ${CODEC}
  const creds = navigator.credentials;
  const ownGet = creds.get, ownCreate = creds.create;
  const waiting = new Map();
  let next = 0;
  const own = (o, props) => {
    for (const [k, value] of Object.entries(props)) Object.defineProperty(o, k, { value, enumerable: typeof value !== 'function', configurable: true, writable: true });
    return o;
  };
  const credential = (op, r) => {
    const R = op === 'get' ? globalThis.AuthenticatorAssertionResponse : globalThis.AuthenticatorAttestationResponse;
    const x = r.response;
    const response = own(Object.create(R ? R.prototype : Object.prototype), op === 'get'
      ? { clientDataJSON: fromB64(x.clientDataJSON), authenticatorData: fromB64(x.authenticatorData), signature: fromB64(x.signature), userHandle: x.userHandle ? fromB64(x.userHandle) : null }
      : {
          clientDataJSON: fromB64(x.clientDataJSON),
          attestationObject: fromB64(x.attestationObject),
          getTransports: () => (x.transports || []).slice(),
          getAuthenticatorData: () => (x.authenticatorData ? fromB64(x.authenticatorData) : null),
          getPublicKey: () => (x.publicKey ? fromB64(x.publicKey) : null),
          getPublicKeyAlgorithm: () => (typeof x.publicKeyAlgorithm === 'number' ? x.publicKeyAlgorithm : -7),
        });
    const P = globalThis.PublicKeyCredential;
    const ext = dec(r.clientExtensionResults || {});
    const c = own(Object.create(P ? P.prototype : Object.prototype), {
      id: r.id,
      rawId: fromB64(r.rawId),
      type: 'public-key',
      authenticatorAttachment: r.authenticatorAttachment ?? null,
      response,
      getClientExtensionResults: () => ext,
    });
    own(c, { toJSON: () => ({ id: r.id, rawId: r.rawId, type: 'public-key', authenticatorAttachment: r.authenticatorAttachment ?? null, clientExtensionResults: r.clientExtensionResults || {}, response: Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v])) }) });
    return c;
  };
  const relay = (op, options) => new Promise((resolve, reject) => {
    const signal = options.signal;
    if (signal && signal.aborted) return reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    const id = ++next;
    waiting.set(id, { op, resolve, reject });
    if (signal) signal.addEventListener('abort', () => {
      if (!waiting.delete(id)) return;
      send(JSON.stringify({ id, cancel: true }));
      reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    }, { once: true });
    send(JSON.stringify({ id, op, publicKey: enc(options.publicKey) }));
  });
  Object.defineProperty(globalThis, ${JSON.stringify(DONE)}, {
    value: (id, answer) => {
      const w = waiting.get(id);
      if (!w) return;
      waiting.delete(id);
      if (answer && answer.credential) w.resolve(credential(w.op, answer.credential));
      else w.reject(new DOMException((answer && answer.error && answer.error.message) || 'The passkey could not be confirmed.', (answer && answer.error && answer.error.name) || 'NotAllowedError'));
    },
  });
  const modal = (o) => linked() && o && typeof o === 'object' && o.publicKey && o.mediation !== 'conditional';
  creds.get = function get(options) {
    return modal(options) ? relay('get', options) : ownGet.apply(this, arguments);
  };
  creds.create = function create(options) {
    return modal(options) ? relay('create', options) : ownCreate.apply(this, arguments);
  };
})();`;

/** The call made on the Mac, in a tab of the same origin. Resolves to {credential} or {error: {name, message}}. */
export function macScript(op: 'get' | 'create', publicKey: unknown): string {
  return `(async () => {
  ${CODEC}
  // Who answers the call in this tab: Chrome itself (its own dialog: iCloud Keychain, Google Password Manager, a
  // phone) or a password manager's override (1Password replaces navigator.credentials in the page). For the log.
  const diag = { origin: location.origin, native: (() => { try { return /\[native code\]/.test(Function.prototype.toString.call(navigator.credentials[${JSON.stringify(op)}])); } catch { return null; } })() };
  try {
    const c = await navigator.credentials[${JSON.stringify(op)}]({ publicKey: dec(${JSON.stringify(publicKey)}) });
    if (!c) return { diag, error: { name: 'NotAllowedError', message: 'No passkey was chosen.' } };
    const r = c.response;
    const opt = (f) => { try { const v = f(); return v == null ? undefined : v; } catch { return undefined; } };
    const response = ${JSON.stringify(op)} === 'get'
      ? { clientDataJSON: toB64(r.clientDataJSON), authenticatorData: toB64(r.authenticatorData), signature: toB64(r.signature), userHandle: r.userHandle ? toB64(r.userHandle) : null }
      : {
          clientDataJSON: toB64(r.clientDataJSON),
          attestationObject: toB64(r.attestationObject),
          transports: opt(() => r.getTransports()),
          authenticatorData: opt(() => toB64(r.getAuthenticatorData())),
          publicKey: opt(() => toB64(r.getPublicKey())),
          publicKeyAlgorithm: opt(() => r.getPublicKeyAlgorithm()),
        };
    return { diag, credential: { id: c.id, rawId: toB64(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment ?? null, clientExtensionResults: enc(c.getClientExtensionResults()), response } };
  } catch (e) {
    return { diag, error: { name: (e && e.name) || 'NotAllowedError', message: (e && e.message) || String(e) } };
  }
})()`;
}

export type RelayRequest = { origin: string; op: 'get' | 'create'; publicKey: Record<string, unknown> };
export type RelayAnswer = { credential: Record<string, unknown> } | { error: { name: string; message: string } };

/** A site origin a passkey may be relayed for: https (or http on localhost), no path. */
export function relayOrigin(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  try {
    const u = new URL(s);
    if (u.origin === 'null' || u.origin !== s) return null;
    if (u.protocol === 'https:') return u.origin;
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return u.origin;
  } catch {
    // not a URL
  }
  return null;
}

/** The binding's payload from a page: checked, never trusted for the origin (that comes from the frame itself). */
export function parsePayload(text: string): { id: number; cancel: true } | { id: number; op: 'get' | 'create'; publicKey: Record<string, unknown> } | null {
  if (text.length > 64_000) return null;
  let m: any;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.id) || m.id <= 0) return null;
  if (m.cancel === true) return { id: m.id, cancel: true };
  if ((m.op !== 'get' && m.op !== 'create') || !m.publicKey || typeof m.publicKey !== 'object' || Array.isArray(m.publicKey)) return null;
  return { id: m.id, op: m.op, publicKey: m.publicKey };
}

/**
 * How long the Mac may take: the site's own timeout, but at least 2 min (the person may first have to find the
 * window and the Mac), at most 3 min.
 */
export function relayTimeout(publicKey: Record<string, unknown>): number {
  const t = Number(publicKey.timeout);
  return Math.min(Math.max(Number.isFinite(t) && t > 0 ? t : 120_000, 120_000), 180_000);
}

/** The answer from the Mac, checked before it reaches a page. */
export function parseAnswer(text: string): RelayAnswer {
  try {
    const m = JSON.parse(text);
    if (m?.credential && typeof m.credential.id === 'string' && typeof m.credential.rawId === 'string' && m.credential.response && typeof m.credential.response.clientDataJSON === 'string') return { credential: m.credential };
    if (m?.error && typeof m.error.name === 'string') return { error: { name: safeName(m.error.name), message: String(m.error.message ?? '').slice(0, 300) } };
  } catch {
    // fall through
  }
  return { error: { name: 'NotAllowedError', message: 'The Mac sent no passkey.' } };
}

/** One log line about a relayed request and its answer, nothing secret: the rpId, how many credentials the site
 *  allowed (and the start of each id), who answered on the Mac (Chrome's own dialog or a password manager's override)
 *  and the start of the credential id that came back. Credential ids are public identifiers, the start is enough. */
export function relayLogLine(publicKey: Record<string, unknown>, output: string | undefined): string {
  const idOf = (v: unknown) => (v && typeof v === 'object' && typeof (v as { $b?: unknown }).$b === 'string' ? String((v as { $b: string }).$b).slice(0, 10) : '?');
  const allow = Array.isArray(publicKey.allowCredentials) ? (publicKey.allowCredentials as { id?: unknown }[]).map((c) => idOf(c?.id)) : [];
  let diag: { origin?: unknown; native?: unknown } = {};
  let id = '';
  try {
    const m = JSON.parse(output ?? '{}');
    diag = m?.diag ?? {};
    id = typeof m?.credential?.id === 'string' ? m.credential.id.slice(0, 10) : '';
  } catch {
    // no answer
  }
  const who = diag.native === true ? "Chrome's own dialog" : diag.native === false ? 'a password manager (override)' : 'unknown';
  return `rpId ${String(publicKey.rpId ?? '(origin)')}, allow ${allow.length ? allow.join(',') : 'any'}, Mac tab ${String(diag.origin ?? '?')} answered by ${who}${id ? `, credential ${id}…` : ''}`;
}

const NAMES = new Set(['NotAllowedError', 'AbortError', 'InvalidStateError', 'NotSupportedError', 'SecurityError', 'ConstraintError', 'UnknownError', 'TimeoutError']);
const safeName = (n: string) => (NAMES.has(n) ? n : 'NotAllowedError');
