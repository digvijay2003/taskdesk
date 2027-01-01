// Writes server/pwstore.cases.json: a Dreamshift vault as the phone listener hands it to the phone app (GET
// /api/vault/passwords, server/pwstore.ts phoneVaultsOf; one archived item the phone must leave out), made by the
// real pwstore.ts with a throwaway phone key, and the plain values each sealed field holds. Both phones' tests read it
// (android/.../PasswordsTest.kt, ios/DreamshiftTests/PasswordVaultTests.swift; server/pwstore.test.ts too): they open
// the keep copy with that key, read the vault key from the token and open every field; it must fail for a field opened
// under another field's name. The boxes are random, so the file is made once.
// Run: node scripts/pwstore-cases.ts server/pwstore.cases.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwcases-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pwcases-secrets-'));
const sl = await import('../server/sitelogins.ts');
const sealed = await import('../server/sealed.ts');
const pw = await import('../server/pwstore.ts');

const person = 'td-alice';
const phone = createECDH('prime256v1');
phone.generateKeys();
const publicKey = phone.getPublicKey().toString('base64');
sl.setPhoneKey(person, publicKey, undefined);

const v = pw.createVault(person, { name: 'Privat', level: 'approval' });
const login = { title: 'Example', urls: ['https://login.example.com/'], username: 'alice@example.com', password: 'pässword-1', otp: 'JBSWY3DPEHPK3PXP', notes: 'Recovery: ask Bob' };
const card = { name: 'Alice Example', number: '4111111111111111', expMonth: '7', expYear: '2031', cvc: '123', zip: '10115' };
const a = pw.putItem(person, v.slug, login);
const b = pw.putItem(person, v.slug, { kind: 'card', title: 'Visa', card });
const gone = pw.putItem(person, v.slug, { title: 'Old', urls: ['https://old.example.com/'], password: 'old-1' });
pw.deleteItem(person, v.slug, gone.id);
const vaults = pw.phoneVaultsOf(person);
const d = phone.getPrivateKey();
// What the phone does: its keep copy gives the vault's key (token), which opens the fields.
const keep = vaults.find((x) => x.slug === v.slug)!.keep!;
const token = sealed.open(d, publicKey, keep, sealed.aadFor('keep', person, v.slug));
fs.writeFileSync(process.argv[2], JSON.stringify({
  d: Buffer.concat([Buffer.alloc(32 - d.length), d]).toString('hex'),
  publicKey,
  page: { person, vaults },
  plain: {
    [a.id]: { username: login.username, password: login.password, otp: login.otp, notes: login.notes },
    [b.id]: { card: JSON.stringify(pw.revealItem(person, v.slug, b.id, token).card) },
  },
}, null, 1) + '\n');
