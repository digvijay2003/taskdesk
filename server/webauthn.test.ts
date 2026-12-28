// Passkeys in Dreamshift's vaults (pwstore.ts `passkey`, webauthn.ts): the store keeps them sealed, agents cannot touch
// them, and the WebAuthn the phones do matches the reference. server/passkey.cases.json is made here once (then fixed,
// like pwfield.cases.json) and opened by ios/DreamshiftTests/PasskeyTests.swift and android PasskeysTest.kt.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH, createHash } from 'node:crypto';
import type { Cbor } from './webauthn.ts';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pk-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pk-secrets-'));
const sl = await import('./sitelogins.ts');
const sealed = await import('./sealed.ts');
const pw = await import('./pwstore.ts');
const wa = await import('./webauthn.ts');

const phone = createECDH('prime256v1');
phone.generateKeys();
const phonePub = phone.getPublicKey().toString('base64');

const KEY_SEED = 'taskdesk passkey case';
const KEY = createHash('sha256').update(KEY_SEED).digest();
const CRED = createHash('sha256').update('taskdesk credential id').digest().subarray(0, 16);
const USER = Buffer.from('user-handle-0001', 'utf8');
const passkeyOf = (rpId = 'example.com') => ({ v: 1, rpId, credentialId: CRED.toString('base64url'), userHandle: USER.toString('base64url'), userName: 'casey@example.com', userDisplayName: 'Casey', key: KEY.toString('base64url'), alg: -7, createdAt: 1_765_000_000_000 });

test('CBOR: the encoder and decoder agree, keys keep their order', () => {
  const m = new Map<Cbor, Cbor>([[1, 2], [3, -7], [-1, 1], ['a', 'text'], ['list', [true, false, 300, 70000]], ['bytes', new Uint8Array([1, 2, 3])]]);
  const back = wa.cborDecode(wa.cborEncode(m)) as Map<Cbor, Cbor>;
  assert.deepEqual([...back.keys()], [1, 3, -1, 'a', 'list', 'bytes']);
  assert.deepEqual(back.get('list'), [true, false, 300, 70000]);
  // RFC 8949 Appendix A examples.
  assert.equal(wa.cborEncode(-7).toString('hex'), '26');
  assert.equal(wa.cborEncode(1000).toString('hex'), '1903e8');
  assert.equal(wa.cborEncode('IETF').toString('hex'), '6449455446');
});

test('a registration a site accepts, and a sign-in it verifies', () => {
  const r = wa.register(KEY, 'example.com', CRED);
  const got = wa.readRegistration(r.attestationObject);
  assert.equal(got.fmt, 'none');
  assert.equal(got.aaguid, wa.AAGUID);
  assert.ok(got.rpIdHash.equals(createHash('sha256').update('example.com').digest()));
  assert.equal(got.flags, 0x5d);
  assert.equal(got.signCount, 0);
  assert.ok(got.credentialId.equals(CRED));
  const cdh = createHash('sha256').update(wa.clientDataJSON('webauthn.get', 'Y2hhbGxlbmdl', 'https://example.com')).digest();
  const a = wa.assert(KEY, 'example.com', cdh);
  assert.equal(a.authenticatorData.length, 37);
  assert.equal(a.authenticatorData[32], 0x1d);
  assert.ok(wa.verifyAssertion(got, 'example.com', a.authenticatorData, cdh, a.signature));
  // Another site, another challenge or a changed byte fail.
  assert.ok(!wa.verifyAssertion(got, 'evil.example', a.authenticatorData, cdh, a.signature));
  assert.ok(!wa.verifyAssertion(got, 'example.com', a.authenticatorData, createHash('sha256').update('x').digest(), a.signature));
});

test('the store keeps a passkey sealed; agents and the web route cannot make or change one', () => {
  const P = 'alice';
  sl.setPhoneKey(P, phonePub, undefined);
  const v = pw.createVault(P, { name: 'Phone', level: 'free' });
  const it = pw.putItem(P, v.slug, { kind: 'passkey', username: 'casey@example.com', passkey: passkeyOf() });
  assert.equal(it.kind, 'passkey');
  assert.deepEqual(it.hosts, ['example.com']);
  assert.equal(it.title, 'example.com');
  const raw = fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'passwords', P, `${v.slug}.json`), 'utf8');
  assert.ok(!raw.includes(KEY.toString('base64url')) && !raw.includes('casey@example.com'));
  assert.equal(pw.revealItem(P, v.slug, it.id).passkey?.key, KEY.toString('base64url'));
  // Not a website login: agents neither list nor fill it.
  assert.ok(!(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.index ?? []).some((m) => m.id === it.id));
  assert.equal(pw.overviewOf(P).find((x) => x.slug === v.slug)!.passkeys, 1);
  assert.throws(() => pw.agentChange(P, { op: 'edit', vault: v.slug, item_id: it.id, fields: { password: 'x' } }), /is a passkey/);
  // Bad passkeys are refused.
  assert.throws(() => pw.putItem(P, v.slug, { kind: 'passkey', passkey: { ...passkeyOf(), alg: -257 } }), /ES256/);
  assert.throws(() => pw.putItem(P, v.slug, { kind: 'passkey', passkey: { ...passkeyOf(), rpId: 'https://example.com' } }), /domain/);
  assert.throws(() => pw.putItem(P, v.slug, { kind: 'passkey', passkey: { ...passkeyOf(), key: 'short' } }), /key/);
  // The phone's own save: sealed there, kept as given.
  const id = 'p'.repeat(26);
  const box = sealed.seal(v.publicKey, JSON.stringify(passkeyOf('login.example.org')), pw.fieldAad(P, v.slug, id, 'passkey'));
  const made = pw.putSealedItem(P, v.slug, { id, kind: 'passkey', title: 'Example', urls: ['https://login.example.org'], fields: { passkey: box } });
  assert.equal(made.kind, 'passkey');
  assert.equal(pw.revealItem(P, v.slug, id).passkey?.rpId, 'login.example.org');
  const shown = pw.phoneVaultsOf(P).find((x) => x.slug === v.slug)!.items.find((i) => i.id === id)!;
  assert.deepEqual(Object.keys(shown.fields), ['passkey']);
});

test('passkey.cases.json (opened by the phone tests): the vault field and the WebAuthn vectors', () => {
  const file = path.join(import.meta.dirname, 'passkey.cases.json');
  if (!fs.existsSync(file)) {
    const Q = 'casey';
    sl.setPhoneKey(Q, phonePub, undefined);
    const v = pw.createVault(Q, { name: 'Passkeys', level: 'approval' });
    const it = pw.putItem(Q, v.slug, { kind: 'passkey', title: 'Example', username: 'casey@example.com', passkey: passkeyOf() });
    const shown = pw.phoneVaultsOf(Q).find((x) => x.slug === v.slug)!;
    const { x, y } = wa.publicOf(KEY);
    const client = wa.clientDataJSON('webauthn.get', 'Y2hhbGxlbmdl', 'https://example.com');
    const cdh = createHash('sha256').update(client).digest();
    const reg = wa.register(KEY, 'example.com', CRED);
    const a = wa.assert(KEY, 'example.com', cdh);
    const cases = {
      person: Q, vault: v.slug, publicKey: shown.publicKey, phonePrivate: phone.getPrivateKey().toString('base64'), phonePublic: phonePub, keep: shown.keep,
      item: shown.items.find((i) => i.id === it.id), passkey: { ...passkeyOf(), key: KEY_SEED },
      aaguid: wa.AAGUID, x: x.toString('base64url'), y: y.toString('base64url'), cose: wa.coseKey(x, y).toString('hex'),
      clientDataJSON: client.toString('utf8'), clientDataHash: cdh.toString('hex'),
      assertion: { authenticatorData: a.authenticatorData.toString('hex'), signature: a.signature.toString('hex') },
      registration: { authenticatorData: reg.authenticatorData.toString('hex'), attestationObject: reg.attestationObject.toString('hex') },
    };
    fs.writeFileSync(file, `${JSON.stringify(cases, null, 2)}\n`);
  }
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const token = sealed.open(Buffer.from(c.phonePrivate, 'base64'), c.phonePublic, c.keep, sealed.aadFor('keep', c.person, c.vault));
  const priv = Buffer.from(JSON.parse(Buffer.from(token.slice(4), 'base64url').toString('utf8')).k, 'base64url');
  const pk = JSON.parse(sealed.open(priv, c.publicKey, c.item.fields.passkey, pw.fieldAad(c.person, c.vault, c.item.id, 'passkey')));
  // The expected passkey stores a public seed in place of the test key.
  assert.deepEqual(pk, { ...c.passkey, key: createHash('sha256').update(c.passkey.key).digest('base64url') });
  const key = Buffer.from(pk.key, 'base64url');
  const cred = Buffer.from(pk.credentialId, 'base64url');
  // The fixed vectors are what this code makes now (the phones match them byte for byte).
  assert.equal(wa.register(key, pk.rpId, cred).attestationObject.toString('hex'), c.registration.attestationObject);
  assert.equal(wa.authenticatorData(pk.rpId, wa.MAKE_FLAGS, 0, { credentialId: cred, ...wa.publicOf(key) }).toString('hex'), c.registration.authenticatorData);
  assert.equal(wa.authenticatorData(pk.rpId, wa.SIGN_FLAGS).toString('hex'), c.assertion.authenticatorData);
  assert.equal(createHash('sha256').update(c.clientDataJSON).digest('hex'), c.clientDataHash);
  const pub = { x: Buffer.from(c.x, 'base64url'), y: Buffer.from(c.y, 'base64url') };
  assert.ok(wa.verifyAssertion(pub, pk.rpId, Buffer.from(c.assertion.authenticatorData, 'hex'), Buffer.from(c.clientDataHash, 'hex'), Buffer.from(c.assertion.signature, 'hex')));
});
