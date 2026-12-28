// WebAuthn as a passkey provider does it (docs/passwords.md "Passkeys"): the authenticator data, the "none"
// attestation of a new passkey and the ES256 signature of a sign-in. The phones do this themselves (ios
// Dreamshift/Passkeys.swift, android vault/Passkeys.kt); this is the reference they are tested against
// (server/passkey.cases.json, made by server/webauthn.test.ts) and the site's side (`verifyAssertion`,
// `readRegistration`) the tests check them with. The server itself never holds an opened passkey.
import { createECDH, createHash, createPrivateKey, createPublicKey, createSign, createVerify, type KeyObject } from 'node:crypto';

/** Dreamshift's AAGUID: sites that list passkey providers show "Dreamshift" for passkeys made here. */
export const AAGUID = 'e7dd4194-41b1-43a8-bf5d-a22712a8583e';
export const FLAGS = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40 } as const;
/** A passkey kept in Dreamshift's vaults: user present and verified (Face ID / fingerprint), synced (backup eligible
 *  and backed up). */
export const SIGN_FLAGS = FLAGS.UP | FLAGS.UV | FLAGS.BE | FLAGS.BS;
export const MAKE_FLAGS = SIGN_FLAGS | FLAGS.AT;

// ---------- CBOR (only what WebAuthn needs: ints, bytes, text, arrays, maps, booleans) ----------

export type Cbor = number | Uint8Array | string | boolean | Cbor[] | Map<Cbor, Cbor>;

function head(major: number, n: number): Buffer {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 0x100) return Buffer.from([(major << 5) | 24, n]);
  if (n < 0x10000) return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  const b = Buffer.alloc(5);
  b[0] = (major << 5) | 26;
  b.writeUInt32BE(n, 1);
  return b;
}

export function cborEncode(v: Cbor): Buffer {
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || Math.abs(v) > 0xffffffff) throw new Error('Only 32-bit integers.');
    return v >= 0 ? head(0, v) : head(1, -1 - v);
  }
  if (typeof v === 'boolean') return Buffer.from([v ? 0xf5 : 0xf4]);
  if (typeof v === 'string') {
    const b = Buffer.from(v, 'utf8');
    return Buffer.concat([head(3, b.length), b]);
  }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cborEncode)]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cborEncode(k), cborEncode(x)])]);
}

export function cborDecode(buf: Uint8Array): Cbor {
  const b = Buffer.from(buf);
  let i = 0;
  const item = (): Cbor => {
    const first = b[i++];
    const major = first >> 5;
    const info = first & 31;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      throw new Error('Unsupported CBOR simple value.');
    }
    let n: number;
    if (info < 24) n = info;
    else if (info === 24) n = b[i++];
    else if (info === 25) (n = b.readUInt16BE(i)), (i += 2);
    else if (info === 26) (n = b.readUInt32BE(i)), (i += 4);
    else throw new Error('Unsupported CBOR length.');
    switch (major) {
      case 0:
        return n;
      case 1:
        return -1 - n;
      case 2:
        return new Uint8Array(b.subarray(i, (i += n)));
      case 3:
        return b.subarray(i, (i += n)).toString('utf8');
      case 4:
        return Array.from({ length: n }, item);
      case 5: {
        const m = new Map<Cbor, Cbor>();
        for (let k = 0; k < n; k++) {
          const key = item();
          m.set(key, item());
        }
        return m;
      }
    }
    throw new Error('Unsupported CBOR type.');
  };
  const out = item();
  if (i !== b.length) throw new Error('Trailing CBOR bytes.');
  return out;
}

// ---------- keys ----------

/** The public point (x, y) of a 32-byte P-256 key. */
export function publicOf(priv: Uint8Array): { x: Buffer; y: Buffer } {
  const e = createECDH('prime256v1');
  e.setPrivateKey(Buffer.from(priv));
  const p = e.getPublicKey();
  return { x: p.subarray(1, 33), y: p.subarray(33, 65) };
}

/** The COSE_Key of an ES256 public key, in CTAP2's canonical order (1, 3, -1, -2, -3). */
export function coseKey(x: Uint8Array, y: Uint8Array): Buffer {
  return cborEncode(new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(x)], [-3, new Uint8Array(y)]]));
}

function privateKeyOf(priv: Uint8Array): KeyObject {
  const { x, y } = publicOf(priv);
  return createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: x.toString('base64url'), y: y.toString('base64url'), d: Buffer.from(priv).toString('base64url') }, format: 'jwk' });
}

// ---------- the authenticator ----------

const uuidBytes = (u: string) => Buffer.from(u.replace(/-/g, ''), 'hex');

/** rpIdHash ‖ flags ‖ signCount (‖ AAGUID ‖ credential id length ‖ credential id ‖ COSE key, for a new passkey). */
export function authenticatorData(rpId: string, flags: number, signCount = 0, attested?: { credentialId: Uint8Array; x: Uint8Array; y: Uint8Array; aaguid?: string }): Buffer {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(signCount >>> 0);
  const parts: Buffer[] = [createHash('sha256').update(rpId, 'utf8').digest(), Buffer.from([flags]), count];
  if (attested) {
    const len = Buffer.alloc(2);
    len.writeUInt16BE(attested.credentialId.length);
    parts.push(uuidBytes(attested.aaguid ?? AAGUID), len, Buffer.from(attested.credentialId), coseKey(attested.x, attested.y));
  }
  return Buffer.concat(parts);
}

/** A new passkey's attestation object: format "none" (a synced passkey proves no hardware), keys in canonical order. */
export function attestationObject(authData: Uint8Array): Buffer {
  return cborEncode(new Map<Cbor, Cbor>([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]));
}

/** What a passkey provider answers to a registration: the attestation object and its authenticator data. */
export function register(priv: Uint8Array, rpId: string, credentialId: Uint8Array): { authenticatorData: Buffer; attestationObject: Buffer } {
  const { x, y } = publicOf(priv);
  const ad = authenticatorData(rpId, MAKE_FLAGS, 0, { credentialId, x, y });
  return { authenticatorData: ad, attestationObject: attestationObject(ad) };
}

/** A sign-in: the authenticator data and the DER ES256 signature over authenticatorData ‖ clientDataHash. */
export function assert(priv: Uint8Array, rpId: string, clientDataHash: Uint8Array): { authenticatorData: Buffer; signature: Buffer } {
  const ad = authenticatorData(rpId, SIGN_FLAGS, 0);
  const s = createSign('sha256');
  s.update(Buffer.concat([ad, Buffer.from(clientDataHash)]));
  return { authenticatorData: ad, signature: s.sign(privateKeyOf(priv)) };
}

// ---------- the site's side (tests) ----------

/** What a site reads from a registration: the rpId hash, flags, the credential id and the public key. */
export function readRegistration(att: Uint8Array): { rpIdHash: Buffer; flags: number; signCount: number; aaguid: string; credentialId: Buffer; x: Buffer; y: Buffer; fmt: string } {
  const m = cborDecode(att) as Map<Cbor, Cbor>;
  const ad = Buffer.from(m.get('authData') as Uint8Array);
  const flags = ad[32];
  if (!(flags & FLAGS.AT)) throw new Error('No attested credential data.');
  const len = ad.readUInt16BE(53);
  const credentialId = ad.subarray(55, 55 + len);
  const cose = cborDecode(ad.subarray(55 + len)) as Map<Cbor, Cbor>;
  if (cose.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1) throw new Error('Not an ES256 key.');
  const hex = ad.subarray(37, 53).toString('hex');
  return { rpIdHash: ad.subarray(0, 32), flags, signCount: ad.readUInt32BE(33), aaguid: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`, credentialId, x: Buffer.from(cose.get(-2) as Uint8Array), y: Buffer.from(cose.get(-3) as Uint8Array), fmt: m.get('fmt') as string };
}

/** A site checks a sign-in: the rpId hash, user present + verified, and the signature with the registered key. */
export function verifyAssertion(pub: { x: Uint8Array; y: Uint8Array }, rpId: string, authData: Uint8Array, clientDataHash: Uint8Array, signature: Uint8Array): boolean {
  const ad = Buffer.from(authData);
  if (!ad.subarray(0, 32).equals(createHash('sha256').update(rpId, 'utf8').digest())) return false;
  if ((ad[32] & (FLAGS.UP | FLAGS.UV)) !== (FLAGS.UP | FLAGS.UV)) return false;
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(pub.x).toString('base64url'), y: Buffer.from(pub.y).toString('base64url') }, format: 'jwk' });
  const v = createVerify('sha256');
  v.update(Buffer.concat([ad, Buffer.from(clientDataHash)]));
  return v.verify(key, Buffer.from(signature));
}

/** The client data a browser or app hashes (WebAuthn §5.8.1): type, challenge, origin, crossOrigin false. */
export function clientDataJSON(type: 'webauthn.create' | 'webauthn.get', challenge: string, origin: string): Buffer {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
}
