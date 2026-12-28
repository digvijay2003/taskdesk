// Writes server/sealed.cases.json: boxes sealed by server/sealed.ts to a throwaway P-256 key, one per purpose, with
// the exact AAD text. The iPhone (ios/DreamshiftTests/SealingTests.swift) and Android (android/.../CryptoTest.kt) open
// each box with that key for its own purpose and must fail for the other one; server/sealed.test.ts does the same here.
// The boxes are random (an ephemeral key each run), so the file is made once and only checked, not compared.
// Run: node scripts/sealed-cases.ts server/sealed.cases.json
import fs from 'node:fs';
import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { SEAL_PURPOSES, aadFor, keyCode, seal } from '../server/sealed.ts';

const key = createECDH('prime256v1');
key.generateKeys();
const pub = key.getPublicKey().toString('base64');
const at = [
  { person: 'td-alice', vault: 'privat', plain: 'ops_example-token' },
  { person: 'td-alice', vault: 'server-prod-freigabe', plain: 'ops_another-token ü' },
];
const boxes = at.flatMap((c) => SEAL_PURPOSES.map((purpose) => ({ purpose, ...c, aad: aadFor(purpose, c.person, c.vault).toString('utf8'), sealed: seal(pub, c.plain, aadFor(purpose, c.person, c.vault)) })));

// A box of before (v 1, AAD "taskdesk-logins/v1/<person>/<vault>"): no device may open it any more.
const eph = createECDH('prime256v1');
const epk = eph.generateKeys();
const k = Buffer.from(hkdfSync('sha256', eph.computeSecret(key.getPublicKey()), Buffer.from('taskdesk-logins/v1'), Buffer.concat([epk, key.getPublicKey()]), 32));
const nonce = randomBytes(12);
const c = createCipheriv('aes-256-gcm', k, nonce);
c.setAAD(Buffer.from('taskdesk-logins/v1/td-alice/privat'));
const ct = Buffer.concat([c.update('ops_example-token'), c.final()]);
const legacy = { person: 'td-alice', vault: 'privat', sealed: { v: 1, epk: epk.toString('base64'), box: Buffer.concat([nonce, ct, c.getAuthTag()]).toString('base64'), kid: keyCode(pub) } };

fs.writeFileSync(process.argv[2], JSON.stringify({ d: key.getPrivateKey('hex'), publicKey: pub, boxes, legacy }, null, 1) + '\n');
