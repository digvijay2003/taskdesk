// The computer as a device of its own for the person's vaults (computerkey.ts, docs/logins.md "Devices"): a computer
// alone holds vaults that ask, the phone's vaults go to a linked computer, the computer's vaults go to a linked phone,
// and nothing is sealed to a key nobody trusts. Fake keys and a fake helper: no real secret anywhere.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH, generateKeyPairSync, sign } from 'node:crypto';

process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-computerkey-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-computerkey-secrets-'));
const helperFile = path.join(process.env.TASKDESK_DATA, 'taskdesk-logins');
fs.writeFileSync(helperFile, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
process.env.TASKDESK_LOGINS_HELPER = helperFile;
process.env.TASKDESK_LOGINS_KEY_FILE = path.join(process.env.TASKDESK_DATA, 'logins-key.json');
const sl = await import('./sitelogins.ts');
const sealed = await import('./sealed.ts');
const pw = await import('./pwstore.ts');
const mac = await import('./loginsmac.ts');
const ck = await import('./computerkey.ts');

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const key = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { pub: e.getPublicKey().toString('base64'), priv: e.getPrivateKey() };
};
/** The phone's Mac guard key (ECDSA P-256, as MacGuard.swift signs). */
const guardKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = publicKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')]).toString('base64');
  return { pub, sign: (text: string) => sign('sha256', Buffer.from(text, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64') };
};
const PASSWORD = ['fake', 'device', 'pass', '7'].join('-');
const opened = (k: { pub: string; priv: Buffer }, box: unknown, purpose: 'keep' | 'release', person: string, slug: string) => sealed.open(k.priv, k.pub, box as import('./sealed.ts').Sealed, sealed.aadFor(purpose, person, slug));

/** The computer's helper, faked: it opens what it is given with the computer's private key, for the purpose asked. */
function fakeHelper(computer: { pub: string; priv: Buffer }, seen: string[] = []) {
  mac._setHelper(async (args, input) => {
    if (args[0] === 'key') return { ok: true, publicKey: computer.pub };
    if (args[0] !== 'open' || !input) return { ok: false };
    const req = JSON.parse(input) as { person: string; purpose?: 'keep' | 'release'; sealed: Record<string, unknown>; title: string };
    seen.push(req.title);
    const tokens: Record<string, string> = {};
    for (const [slug, box] of Object.entries(req.sealed)) tokens[slug] = opened(computer, box, req.purpose ?? 'release', req.person, slug);
    return { ok: true, tokens };
  });
}

test('a computer alone holds a vault that asks: sealed only to its key, and what it opens reads the vault', () => {
  const P = 'carol';
  const computer = key();
  assert.throws(() => pw.createVault(P, { name: 'Bank', level: 'approval' }), /set up the phone app .* or this computer/);
  sl.registerComputerKey(P, { publicKey: computer.pub, host: 'carols-mac' });
  const v = pw.createVault(P, { name: 'Bank', level: 'approval' });
  const it = pw.putItem(P, v.slug, { title: 'Bank', urls: ['bank.example.com'], username: 'carol', password: PASSWORD });
  const stored = pw.storedVaults(P).find((x) => x.slug === v.slug)!;
  assert.equal(stored.keep, undefined);
  assert.ok(sealed.isSealed(stored.keepComputers?.[0], computer.pub));
  // Its own copy reads the vault (the computer's reading); the release copy is what an approval hands over.
  const token = opened(computer, stored.keepComputers?.[0], 'keep', P, v.slug);
  assert.equal(pw.revealItem(P, v.slug, it.id, token).password, PASSWORD);
  const lv = sl.vaultsOf(P).find((x) => x.slug === v.slug)!;
  assert.equal(lv.tier, 'request');
  assert.equal(lv.sealed, undefined);
  assert.equal(opened(computer, lv.sealedComputers?.[0], 'release', P, v.slug), token);
  // A keep box never opens as a release box: an approval cannot hand over the computer's own copy.
  assert.throws(() => opened(computer, stored.keepComputers?.[0], 'release', P, v.slug));
  // A vault that never fills for agents: only the computer's keep copy, no website-login vault.
  const n = pw.createVault(P, { name: 'Diary', level: 'never' });
  assert.ok(sealed.isSealed(pw.storedVaults(P).find((x) => x.slug === n.slug)!.keepComputers?.[0], computer.pub));
  assert.equal(sl.vaultsOf(P).some((x) => x.slug === n.slug), false);
  assert.deepEqual(pw.overviewOf(P).map((x) => [x.slug, x.onPhone, x.onComputer]), [[v.slug, false, true], [n.slug, false, true]]);
});

test('setting up the computer: the same key again is fine, another key only with replace (its copies go)', () => {
  const P = 'dave';
  const a = key();
  const b = key();
  assert.throws(() => sl.registerComputerKey(P, { publicKey: 'AAAA', host: 'x' }), /P-256/);
  sl.registerComputerKey(P, { publicKey: a.pub, host: 'daves-mac' });
  const v = pw.createVault(P, { name: 'Work', level: 'approval' });
  assert.ok(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers?.[0]);
  assert.equal(sl.registerComputerKey(P, { publicKey: a.pub, host: 'daves-mac' }).publicKey, a.pub);
  assert.throws(() => sl.registerComputerKey(P, { publicKey: b.pub, host: 'daves-mac' }), /another key/);
  sl.registerComputerKey(P, { publicKey: b.pub, host: 'daves-new-mac' }, true);
  assert.equal(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers?.[0], undefined);
  // The old key's keep copy is no longer counted as the computer's.
  assert.equal(pw.overviewOf(P).find((x) => x.slug === v.slug)!.onComputer, false);
  assert.equal(sl.macSignedKey(P), null);
});

test('linking, the phone\'s half: its vaults go to the computer, and the computer keeps the vaults only it has', () => {
  const P = 'erin';
  const phone = key();
  const computer = key();
  const guard = guardKey();
  sl.setPhoneKey(P, phone.pub, undefined);
  const fromPhone = pw.createVault(P, { name: 'Phone vault', level: 'approval' });
  sl.registerComputerKey(P, { publicKey: computer.pub, host: 'erins-mac' });
  const fromComputer = pw.createVault(P, { name: 'Both', level: 'approval' });
  // Made while both keys were there: sealed to both at once.
  const both = sl.vaultsOf(P).find((x) => x.slug === fromComputer.slug)!;
  assert.ok(sealed.isSealed(both.sealed, phone.pub) && sealed.isSealed(both.sealedComputers?.[0], computer.pub));
  // The phone's own vault has no computer copy yet: that is what the phone seals over when they link.
  assert.deepEqual(Object.keys(pw.macKeepNeeds(P)), [fromPhone.slug]);
  // The phone sees the computer key as not signed yet, so it signs it and seals its copies (MacView.swift addMacLogins).
  assert.equal(sl.macSignedKey(P), null);
  sl.notePairing(P, { phoneKey: guard.pub, loginsKey: computer.pub, host: 'erins-mac' });
  assert.ok(sl.overview(P).macToAdd);
  const text = sl.macKeyText(computer.pub);
  const keepBox = pw.macKeepNeeds(P)[fromPhone.slug];
  const token = opened(phone, keepBox, 'keep', P, fromPhone.slug);
  const releaseBox = sl.vaultsOf(P).find((x) => x.slug === fromPhone.slug)!.sealed;
  const release = opened(phone, releaseBox, 'release', P, fromPhone.slug);
  sl.setMacKey(P, { publicKey: computer.pub, text, signature: guard.sign(text), sealed: { [fromPhone.slug]: sealed.seal(computer.pub, release, sealed.aadFor('release', P, fromPhone.slug)) } });
  assert.equal(pw.setKeepMac(P, { [fromPhone.slug]: sealed.seal(computer.pub, token, sealed.aadFor('keep', P, fromPhone.slug)) }), 1);
  // A box for another key is refused.
  assert.throws(() => pw.setKeepMac(P, { [fromPhone.slug]: sealed.seal(phone.pub, token, sealed.aadFor('keep', P, fromPhone.slug)) }), /not sealed to the computer key/);
  assert.deepEqual(pw.macKeepNeeds(P), {});
  assert.equal(opened(computer, pw.storedVaults(P).find((x) => x.slug === fromPhone.slug)!.keepComputers?.[0], 'keep', P, fromPhone.slug), token);
  // The vault made while both were there kept its computer copy (the phone sent none for it).
  assert.ok(sealed.isSealed(sl.vaultsOf(P).find((x) => x.slug === fromComputer.slug)!.sealedComputers?.[0], computer.pub));
  assert.equal(sl.macSignedKey(P), computer.pub);
  assert.equal(sl.macLinked(P), true);
  assert.equal(sl.overview(P).macToAdd, null);
  assert.equal(sl.overview(P).mac?.by, 'computer');
});

test('linking, the computer\'s half: its vaults go to the phone after Touch ID there, sealed on the computer', async () => {
  const P = 'frank';
  const phone = key();
  const computer = key();
  const guard = guardKey();
  sl.registerComputerKey(P, { publicKey: computer.pub, host: 'franks-mac' });
  const onlyHere = pw.createVault(P, { name: 'Taxes', level: 'approval' });
  const never = pw.createVault(P, { name: 'Diary', level: 'never' });
  const it = pw.putItem(P, onlyHere.slug, { title: 'Tax office', urls: ['tax.example.com'], username: 'frank', password: PASSWORD });
  // No phone yet: nothing to share.
  assert.deepEqual(pw.macShareNeeds(P), []);
  const ktext = JSON.stringify({ key: phone.pub, kind: 'logins-key', v: 1 });
  sl.setPhoneKey(P, phone.pub, { text: ktext, signature: guard.sign(ktext) });
  assert.deepEqual(pw.macShareNeeds(P).map((v) => v.slug).sort(), [never.slug, onlyHere.slug].sort());
  const seen: string[] = [];
  fakeHelper(computer, seen);
  // The server's call to the computer, faked: what macagent.ts does with a `logins-share` (the trusted phone key).
  let calls = 0;
  ck._setCall(
    async (_person, msg) => {
      calls++;
      return { ...(await mac.shareHere(msg, phone.pub)) } as Awaited<ReturnType<typeof import('./macchannel.ts').guardCall>>;
    },
    () => true,
  );
  const r = await ck.shareToPhone(P);
  assert.deepEqual(r, { shared: 2 });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /give your phone these vaults/);
  // The phone opens its own copy now, and approves with its release copy.
  const stored = pw.storedVaults(P).find((x) => x.slug === onlyHere.slug)!;
  const token = opened(phone, stored.keep, 'keep', P, onlyHere.slug);
  assert.equal(pw.revealItem(P, onlyHere.slug, it.id, token).password, PASSWORD);
  assert.equal(opened(phone, sl.vaultsOf(P).find((x) => x.slug === onlyHere.slug)!.sealed, 'release', P, onlyHere.slug), token);
  // A never vault gets no release copy (it never fills for agents).
  assert.equal(sl.vaultsOf(P).some((x) => x.slug === never.slug), false);
  assert.ok(sealed.isSealed(pw.storedVaults(P).find((x) => x.slug === never.slug)!.keep, phone.pub));
  // Nothing left: no second dialog.
  assert.deepEqual(await ck.shareToPhone(P, true), { shared: 0 });
  assert.equal(calls, 1);
});

test('the computer asks at most once an hour for the same list, and only with a signed phone key', async () => {
  const P = 'gina';
  const phone = key();
  const computer = key();
  sl.registerComputerKey(P, { publicKey: computer.pub, host: 'ginas-mac' });
  pw.createVault(P, { name: 'Taxes', level: 'approval' });
  let calls = 0;
  ck._setCall(
    async () => {
      calls++;
      return { ok: false, error: 'Not approved on the computer.' };
    },
    () => true,
  );
  // A phone key without the guard key's signature: the computer could not trust it, so it is not even asked.
  sl.setPhoneKey(P, phone.pub, undefined);
  assert.deepEqual(await ck.shareToPhone(P), { shared: 0 });
  assert.equal(calls, 0);
  const guard = guardKey();
  const ktext = JSON.stringify({ key: phone.pub, kind: 'logins-key', v: 1 });
  sl.setPhoneKey(P, phone.pub, { text: ktext, signature: guard.sign(ktext) });
  assert.equal((await ck.shareToPhone(P)).error, 'Not approved on the computer.');
  assert.deepEqual(await ck.shareToPhone(P), { shared: 0 });
  assert.equal(calls, 1);
  // The person's own click asks again at once.
  await ck.shareToPhone(P, true);
  assert.equal(calls, 2);
});

test('the computer\'s share request: only well-formed boxes; keep boxes never open as release on the computer', async () => {
  assert.equal(mac.readShare({ person: 'x', vaults: [] }), null);
  assert.equal(mac.readShare({ person: 'x', vaults: [{ slug: 'Bad Slug', name: 'a', level: 'approval', keepMac: { v: 2, epk: 'a', box: 'b', kid: 'c' } }] }), null);
  assert.equal(mac.readShare({ person: 'x', vaults: [{ slug: 'ok', name: 'a', level: 'root', keepMac: { v: 2, epk: 'a', box: 'b', kid: 'c' } }] }), null);
  // A name that is not the slug's own is shown with the slug (the dialog cannot pass one vault off as another).
  assert.equal(mac.readShare({ person: 'x', vaults: [{ slug: 'taxes', name: 'Holiday photos', level: 'approval', keepMac: { v: 2, epk: 'a', box: 'b', kid: 'c' } }] })?.vaults[0].name, 'Holiday photos (taxes)');
  // An approval request (logins-ask) has no purpose field: the helper opens release boxes only (loginsmac.ts run).
  const computer = key();
  const seen: { purpose?: string }[] = [];
  mac._setNotify(() => {});
  mac._setHelper(async (_args, input) => (seen.push(JSON.parse(input!)), { ok: false }));
  const answered = new Promise((resolve) => mac.loginsAskHere({ id: 'login_aaaaaaaaaaaa', rev: 1, person: 'x', taskTitle: 't', reason: 'r', sites: ['a.example.com'], items: [], minutes: 60, sealed: { v1: sealed.seal(computer.pub, 'tok', sealed.aadFor('keep', 'x', 'v1')) }, vaultNames: { v1: 'v1' } }, resolve));
  await answered;
  assert.equal(seen[0].purpose, undefined);
});

test('set up again binds the key: the computer is asked to rebind, and a bound key is stored as bound', async () => {
  const P = 'hana';
  const old = key();
  const bound = key();
  const msgs: Record<string, unknown>[] = [];
  ck._setCall(
    async (_person, msg) => {
      msgs.push(msg);
      // What macagent.ts answers (registerHere): the signed helper made a new key in its keychain group.
      return msg.rebind ? { ok: true, publicKey: bound.pub, host: 'hanas-mac', bound: true } : { ok: true, publicKey: old.pub, host: 'hanas-mac', bound: false };
    },
    () => true,
  );
  assert.equal((await ck.setUpComputer(P)).bound, undefined);
  const m = await ck.setUpComputer(P, true);
  assert.deepEqual(msgs.map((x) => x.rebind), [false, true]);
  assert.equal(m.publicKey, bound.pub);
  assert.equal(sl.macKeyOf(P)!.bound, true);
  // The phone apps ask by themselves to link it again (relink), only once a phone holds the vaults' key.
  assert.equal(sl.overview(P).relink, null, 'no phone: nothing to link');
  sl.setPhoneKey(P, key().pub, undefined);
  assert.deepEqual(sl.overview(P).relink, { host: 'hanas-mac', label: 'hanas-mac', mac: null });
});

test('POST /api/site-logins/computer/share reaches the shareToPhone handler instead of returning 404', async () => {
  const { Readable } = await import('node:stream');
  const { Router } = await import('./routes/router.ts');
  const { register } = await import('./routes/sitelogins.ts');
  const { LOCAL_CTX } = await import('./ctx.ts');
  const router = new Router();
  register(router);

  const req = Object.assign(Readable.from(['{}']), {
    method: 'POST',
    url: '/api/site-logins/computer/share',
    headers: { 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' },
  });
  let status = 0;
  let body = '';
  const res = {
    writeHead(s: number) {
      status = s;
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  };
  await router.handle(LOCAL_CTX, req as never, res as never, new URL('http://127.0.0.1/api/site-logins/computer/share'));
  assert.equal(status, 200);
  assert.deepEqual(JSON.parse(body), { ok: true, shared: 0 });
});
