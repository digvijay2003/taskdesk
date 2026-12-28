// A Windows PC and a Linux desktop as devices for the person's vaults, end to end: the server's one path
// (computerkey.ts, sitelogins.ts, pwstore.ts, loginsonmac.ts, connseal.ts) against the desktop app's real end
// (electron/devicekey.cjs) with its stores and dialogs mocked. Set up, link with the phone (the pairing's one code),
// keep copies, releases, "Asks you" connectors, and removal. Fake keys only.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createECDH, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-computerdevice-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-computerdevice-secrets-'));
const sl = await import('./sitelogins.ts');
const sealed = await import('./sealed.ts');
const pw = await import('./pwstore.ts');
const ck = await import('./computerkey.ts');
const lom = await import('./loginsonmac.ts');
const connseal = await import('./connseal.ts');
const sig = await import('./macguardsig.ts');
const dk = createRequire(import.meta.url)('../electron/devicekey.cjs');

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const PASSWORD = ['fake', 'pc', 'pass', '3'].join('-');
const key = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { pub: e.getPublicKey().toString('base64'), priv: e.getPrivateKey() };
};
const guardKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = publicKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')]).toString('base64');
  return { pub, sign: (text: string) => sign('sha256', Buffer.from(text, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64') };
};
/** Electron's safeStorage, mocked: reversible, but never the plain text on disk. */
const fakeSafeStorage = (backend = 'gnome_libsecret') => ({
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => backend,
  encryptString: (s: string) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`),
  decryptString: (b: Buffer) => Buffer.from(b.toString().slice(4), 'hex').toString(),
});

/** The desktop app's device for a platform, with its dialogs answered by `answers` (true = yes). */
function pc(platform: 'windows' | 'linux', o: { hello?: boolean; backend?: string; answers?: boolean[] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `td-${platform}-device-`));
  const asked: string[] = [];
  const answers = o.answers ?? [];
  const helloCalls: string[] = [];
  const device = dk.createDevice({
    platform,
    host: `${platform}-box`,
    keyStore: dk.createKeyStore({ platform, file: path.join(dir, 'device-key.json'), safeStorage: fakeSafeStorage(o.backend) }),
    presence: dk.createPresence({
      platform,
      dialog: async ({ title }: { title: string }) => (asked.push(title), answers.length ? answers.shift()! : true),
      hello: async (mode: string) => (helloCalls.push(mode), mode === 'check' ? (o.hello ? 'Available' : 'NotConfiguredForUser') : 'Verified'),
    }),
    pairFile: path.join(dir, 'device-pairing.json'),
  });
  return { device, asked, helloCalls, dir };
}
/** The server's channel to that computer, as computeragent.cjs answers it. */
function route(device: ReturnType<typeof pc>['device'], platform: 'windows' | 'linux') {
  ck._setCall(
    (async (_person: string | null, msg: Record<string, unknown>) => {
      if (msg.t === 'logins-key') return device.register();
      if (msg.t === 'logins-share') return device.share(msg);
      return { ok: false };
    }) as never,
    () => true,
    () => platform,
  );
}
/** One release on the computer: what loginsonmac.ts askOnMac sends, and the computer's answer. */
const release = (device: ReturnType<typeof pc>['device'], person: string, slug: string, box: unknown) =>
  new Promise<{ ok: boolean; tokens?: Record<string, string> }>((resolve) => {
    assert.ok(device.ask({ id: `login_${randomBytes(6).toString('hex')}`, rev: 1, person, taskTitle: 'Pay the bill', reason: 'Log in to the bank', sites: ['bank.example.com'], items: [{ title: 'Bank', host: 'bank.example.com', vault: 'Bank' }], minutes: 60, sealed: { [slug]: box }, vaultNames: { [slug]: 'Bank' } }, resolve));
  });

test('a Windows PC sets itself up: its key with Windows data protection, Windows Hello, and the vault opens on it alone', async () => {
  const P = 'wanda';
  const w = pc('windows', { hello: true });
  route(w.device, 'windows');
  const m = await ck.setUpComputer(P);
  assert.deepEqual([m.platform, m.store, m.presence, m.by], ['windows', 'dpapi', 'hello', 'computer']);
  // The private half is not on disk in the clear.
  const file = JSON.parse(fs.readFileSync(path.join(w.dir, 'device-key.json'), 'utf8'));
  assert.equal(file.store, 'dpapi');
  assert.match(Buffer.from(file.secret, 'base64').toString(), /^enc:/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(w.dir, 'device-key.json')).mode & 0o777, 0o600);
  const v = pw.createVault(P, { name: 'Bank', level: 'approval' });
  const it = pw.putItem(P, v.slug, { title: 'Bank', urls: ['bank.example.com'], username: 'wanda', password: PASSWORD });
  const lv = sl.vaultsOf(P).find((x) => x.slug === v.slug)!;
  assert.ok(sealed.isSealed(lv.sealedComputers?.[0], m.publicKey));
  // The release: the dialog, then Windows Hello, then the token that reads the vault.
  const r = await release(w.device, P, v.slug, lv.sealedComputers?.[0]);
  assert.equal(r.ok, true);
  assert.deepEqual(w.helloCalls, ['check', 'ask']);
  assert.match(w.asked.at(-1)!, /sign you in to bank\.example\.com/);
  assert.equal(pw.revealItem(P, v.slug, it.id, r.tokens![v.slug]).password, PASSWORD);
  // The computer's own keep copy never opens as a release (an approval cannot hand it out).
  const keep = pw.storedVaults(P).find((x) => x.slug === v.slug)!.keepComputers?.[0];
  assert.equal((await release(w.device, P, v.slug, keep)).ok, false);
  // "Set up" again: the same key, nothing lost.
  assert.equal((await ck.setUpComputer(P)).publicKey, m.publicKey);
  assert.ok(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers?.[0]);
});

test('a Linux desktop: the keyring when there is one, else a file only its user reads; a dialog for each release', async () => {
  const P = 'linus';
  const l = pc('linux', { answers: [false, true] });
  route(l.device, 'linux');
  const m = await ck.setUpComputer(P);
  assert.deepEqual([m.platform, m.store, m.presence], ['linux', 'keyring', 'dialog']);
  const v = pw.createVault(P, { name: 'Bank', level: 'approval' });
  const box = sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers?.[0];
  // No: nothing opens. Yes: it opens. Linux never asks Windows Hello.
  const no = await release(l.device, P, v.slug, box);
  assert.equal(no.ok, false);
  assert.equal(no.tokens, undefined);
  const yes = await release(l.device, P, v.slug, box);
  assert.equal(yes.ok, true);
  assert.deepEqual(l.helloCalls, []);
  assert.equal(l.asked.length, 2);
  // No keyring (safeStorage's basic_text): the plain key in a 0600 file, and the setup says so.
  const f = pc('linux', { backend: 'basic_text' });
  route(f.device, 'linux');
  const m2 = await ck.setUpComputer('lena');
  assert.equal(m2.store, 'file');
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(f.dir, 'device-key.json')).mode & 0o777, 0o600);
});

test('approvals of a Windows or Linux computer count (the app there asks for every command); bound is the Mac\'s alone', () => {
  const P = 'wim';
  const k = key();
  sl.registerComputerKey(P, { publicKey: k.pub, host: 'wims-pc', bound: true, platform: 'windows', store: 'dpapi', presence: 'dialog' });
  assert.equal(sl.macKeyOf(P)!.bound, undefined);
  lom._setGuardOn(() => false);
  assert.equal(lom.macTrusted(P), true);
  // A Mac's key still follows the Computer guard or the signed helper.
  const M = 'mia';
  sl.registerComputerKey(M, { publicKey: key().pub, host: 'mias-mac' });
  assert.equal(lom.macTrusted(M), false);
  lom._setGuardOn(() => true);
  assert.equal(lom.macTrusted(M), true);
  // Unknown words from a computer are not kept.
  sl.registerComputerKey('odd', { publicKey: key().pub, host: 'x', platform: 'beos', store: 'cloud', presence: 'none' });
  assert.deepEqual([sl.macKeyOf('odd')!.platform, sl.macKeyOf('odd')!.store], [undefined, undefined]);
});

test('a PC whose key came only through the phone\'s pairing (no Set up there) is still a PC', () => {
  const P = 'paula';
  const k = key();
  const guard = guardKey();
  sl.notePairing(P, { phoneKey: guard.pub, loginsKey: k.pub, host: 'PAULA-PC', platform: 'windows' });
  const text = sl.macKeyText(k.pub);
  sl.setMacKey(P, { publicKey: k.pub, text, signature: guard.sign(text), sealed: {} });
  assert.equal(sl.macKeyOf(P)!.platform, 'windows');
  lom._setGuardOn(() => false);
  assert.equal(lom.macTrusted(P), true);
});

test('linking a PC with the phone: one code on both, the phone\'s vaults go to the PC and the PC\'s to the phone', async () => {
  const P = 'pia';
  const w = pc('windows');
  route(w.device, 'windows');
  const phone = key();
  const guard = guardKey();
  // The phone's vault from before the PC was set up.
  sl.setPhoneKey(P, phone.pub, undefined);
  const phoneVault = pw.createVault(P, { name: 'Phone vault', level: 'approval' });
  const m = await ck.setUpComputer(P);

  // The pairing (macguard.ts pairBegin / pairMac → devicekey.cjs): commit, key + nonce, one code confirmed on the PC.
  const nonce = randomBytes(16).toString('base64');
  const begin = w.device.pairBegin(sig.pairCommit(guard.pub, nonce));
  assert.equal(begin.ok, true);
  assert.equal(begin.loginsKey, m.publicKey);
  const paired = await w.device.pair(guard.pub, nonce);
  assert.equal(paired.ok, true);
  // The same code the phone computes (macguardsig.ts, MacGuard.swift), and the PC asked the person with it.
  assert.equal(paired.code, sig.pairCode(guard.pub, m.publicKey, nonce, begin.macNonce));
  assert.deepEqual(w.device.guardInfo(), { on: false, paired: true, phone: guard.pub, mac: w.device.guardInfo().mac, grants: [] });
  sl.notePairing(P, { phoneKey: guard.pub, loginsKey: paired.loginsKey, host: m.host });

  // The phone's half: it signs the PC's key and seals its own vault's copies to it (mobile.ts setMacKey, setKeepMac).
  const text = sl.macKeyText(m.publicKey);
  const rel = sealed.open(phone.priv, phone.pub, sl.vaultsOf(P).find((x) => x.slug === phoneVault.slug)!.sealed!, sealed.aadFor('release', P, phoneVault.slug));
  sl.setMacKey(P, { publicKey: m.publicKey, text, signature: guard.sign(text), sealed: { [phoneVault.slug]: sealed.seal(m.publicKey, rel, sealed.aadFor('release', P, phoneVault.slug)) } });
  const needs = pw.macKeepNeeds(P);
  const keepTok = sealed.open(phone.priv, phone.pub, needs[phoneVault.slug], sealed.aadFor('keep', P, phoneVault.slug));
  pw.setKeepMac(P, { [phoneVault.slug]: sealed.seal(m.publicKey, keepTok, sealed.aadFor('keep', P, phoneVault.slug)) });
  assert.equal(sl.macLinked(P), true);
  // The PC keeps its platform words through the phone's signature.
  assert.deepEqual([sl.macKeyOf(P)!.platform, sl.macKeyOf(P)!.store], ['windows', 'dpapi']);
  // The PC opens the phone's vault now.
  const r = await release(w.device, P, phoneVault.slug, sl.vaultsOf(P).find((x) => x.slug === phoneVault.slug)!.sealedComputers?.[0]);
  assert.equal(r.tokens?.[phoneVault.slug], rel);

  // The PC's half: a vault only the PC holds (made before the phone was there; one person with the same PC and phone)
  // goes to the phone, sealed on the PC to the phone key the paired phone signed.
  const Q = 'quinn';
  await ck.setUpComputer(Q);
  const pcOnly = pw.createVault(Q, { name: 'PC only', level: 'approval' });
  const it = pw.putItem(Q, pcOnly.slug, { title: 'Tax', urls: ['tax.example.com'], username: 'quinn', password: PASSWORD });
  const ktext = JSON.stringify({ key: phone.pub, kind: 'logins-key', v: 1 });
  sl.setPhoneKey(Q, phone.pub, { text: ktext, signature: guard.sign(ktext) });
  // The phone key without the paired phone's signature: the PC refuses it.
  assert.equal((await w.device.share({ person: Q, key: { publicKey: phone.pub, text: ktext, signature: guardKey().sign(ktext) }, vaults: pw.macShareNeeds(Q) })).ok, false);
  const shared = await ck.shareToPhone(Q, true);
  assert.deepEqual(shared, { shared: 1 });
  const keep = pw.storedVaults(Q).find((x) => x.slug === pcOnly.slug)!.keep;
  const tok = sealed.open(phone.priv, phone.pub, keep!, sealed.aadFor('keep', Q, pcOnly.slug));
  assert.equal(pw.revealItem(Q, pcOnly.slug, it.id, tok).password, PASSWORD);
  // And its release copy, so the phone approves it too.
  assert.equal(sealed.open(phone.priv, phone.pub, sl.vaultsOf(Q).find((x) => x.slug === pcOnly.slug)!.sealed!, sealed.aadFor('release', Q, pcOnly.slug)), tok);
  assert.match(w.asked.at(-1)!, /give your phone these vaults/);

  // "Stop approvals on this phone": the phone's signed unpair; the PC forgets that phone.
  const at = Date.now();
  const unpair = JSON.stringify({ v: 1, kind: 'unpair', mac: w.device.guardInfo().mac, at });
  assert.equal(w.device.unpair(unpair, 'bad').ok, false);
  assert.equal(w.device.unpair(unpair, guard.sign(unpair)).ok, true);
  assert.equal(w.device.guardInfo().paired, false);
});

test('a code that does not fit the phone\'s commitment, or a no on the PC, pairs nothing', async () => {
  const w = pc('linux', { answers: [false] });
  const guard = guardKey();
  const nonce = randomBytes(16).toString('base64');
  w.device.pairBegin(sig.pairCommit(guard.pub, nonce));
  assert.match((await w.device.pair(guardKey().pub, nonce)).error!, /does not fit/);
  w.device.pairBegin(sig.pairCommit(guard.pub, nonce));
  assert.equal((await w.device.pair(guard.pub, nonce)).ok, false);
  assert.equal(w.device.guardInfo().paired, false);
  // No step 1: nothing.
  assert.match((await w.device.pair(guard.pub, nonce)).error!, /again/);
});

test('removing the PC: its copies go, its approvals stop, and an "Asks you" connector opens on the phone only', async () => {
  const P = 'rolf';
  const w = pc('windows');
  route(w.device, 'windows');
  const phone = key();
  sl.setPhoneKey(P, phone.pub, undefined);
  const m = await ck.setUpComputer(P);
  const v = pw.createVault(P, { name: 'Keys', level: 'approval' });
  assert.deepEqual(connseal.opensOn(P, v.slug), ['phone', 'computer']);
  const box = sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers?.[0];
  assert.equal(sl.removeMacKey(P), m.publicKey);
  assert.equal(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers?.[0], undefined);
  assert.deepEqual(connseal.opensOn(P, v.slug), ['phone']);
  assert.equal(pw.overviewOf(P).find((x) => x.slug === v.slug)!.onComputer, false);
  // The PC's old release box does not come back with a new setup: it was for that key, and the server dropped it.
  assert.ok(box);
  // Set up again: a vault made now is sealed to it again.
  await ck.setUpComputer(P);
  const v2 = pw.createVault(P, { name: 'Keys 2', level: 'approval' });
  assert.deepEqual(connseal.opensOn(P, v2.slug), ['phone', 'computer']);
});

/** The server's channel to several computers, by their channel ids: each answers as its own desktop app does. */
function routeMany(devices: Record<string, { device: ReturnType<typeof pc>['device']; platform: 'windows' | 'linux' } | { mac: ReturnType<typeof key> }>) {
  ck._setCall(
    (async (_person: string | null, msg: Record<string, unknown>, _ms: number, _cap: string, node?: string | null) => {
      const d = devices[node ?? ''];
      if (!d) return { ok: false, error: 'not connected' };
      if ('mac' in d) return msg.t === 'logins-key' ? { ok: true, publicKey: d.mac.pub, host: `${node}-host`, bound: true } : { ok: false };
      if (msg.t === 'logins-key') return d.device.register();
      if (msg.t === 'logins-share') return d.device.share(msg);
      return { ok: false };
    }) as never,
    () => true,
    (_person: string, node?: string | null) => {
      const d = devices[node ?? ''];
      return d && !('mac' in d) ? d.platform : 'mac';
    },
    (_person: string, macId?: string | null) => (macId && devices[macId] ? macId : null),
  );
}

test('several computers per person: a Mac and a Windows PC each with their own key and copies; either approves; one is removed on its own', async () => {
  const P = 'theo';
  const macKey = key();
  const w = pc('windows', { answers: [true, true] });
  routeMany({ 'node-mac': { mac: macKey }, 'node-pc': { device: w.device, platform: 'windows' } });
  const mac = await ck.setUpComputer(P, false, 'node-mac');
  const win = await ck.setUpComputer(P, false, 'node-pc');
  assert.deepEqual(sl.computersOf(P).map((m) => [m.host, m.platform ?? 'mac', m.node]), [['node-mac-host', 'mac', 'node-mac'], ['windows-box', 'windows', 'node-pc']]);
  // Setting one up again keeps the other.
  assert.equal((await ck.setUpComputer(P, false, 'node-mac')).publicKey, mac.publicKey);
  assert.equal(sl.computersOf(P).length, 2);
  // A vault that asks: one release box and one keep copy per computer.
  const v = pw.createVault(P, { name: 'Bank', level: 'approval' });
  const it = pw.putItem(P, v.slug, { title: 'Bank', urls: ['bank.example.com'], username: 'theo', password: PASSWORD });
  const lv = sl.vaultsOf(P).find((x) => x.slug === v.slug)!;
  assert.equal(lv.sealedComputers!.length, 2);
  assert.ok(sl.boxFor(lv.sealedComputers, mac.publicKey) && sl.boxFor(lv.sealedComputers, win.publicKey));
  assert.equal(pw.storedVaults(P).find((x) => x.slug === v.slug)!.keepComputers!.length, 2);
  // Each computer is asked with the box for its own key, and either one approves.
  lom._setGuardOn(() => false);
  assert.equal(lom.computerTrusted(P, sl.computerByKey(P, mac.publicKey)), true, 'the Mac key is bound');
  const ask = () => sl.requestLogin({ person: P, taskId: `t-${randomBytes(3).toString('hex')}`, taskTitle: 'Pay', reason: 'Log in', site: 'bank.example.com', host: 'bank.example.com', vaults: [v.slug], item: { vault: v.slug, id: it.id, title: 'Bank' } }).grant;
  const g1 = ask();
  const forPc = sl.macAskOf(g1, win.publicKey)!;
  const forMac = sl.macAskOf(g1, mac.publicKey)!;
  assert.notEqual(forPc.sealed[v.slug].kid, forMac.sealed[v.slug].kid);
  // The PC opens its own box (the Mac's box shows no dialog there) and its answer approves.
  assert.equal(w.device.ask({ ...forMac, id: 'login_other' }, () => assert.fail('answered')), false);
  const pcAnswer = await new Promise<{ ok: boolean; tokens?: Record<string, string> }>((resolve) => assert.ok(w.device.ask(forPc, resolve)));
  await lom.onMacLoginsEvent(P, { t: 'logins-local', id: g1.id, rev: g1.rev, ok: true, tokens: pcAnswer.tokens }, 'node-pc');
  assert.equal(sl.getLoginGrant(g1.id)!.state, 'active');
  // The Mac approves another request with its own box (Touch ID there, its own key).
  const g2 = ask();
  const box = sl.macAskOf(g2, mac.publicKey)!.sealed[v.slug];
  const token = sealed.open(macKey.priv, macKey.pub, box, sealed.aadFor('release', P, v.slug));
  await lom.onMacLoginsEvent(P, { t: 'logins-local', id: g2.id, rev: g2.rev, ok: true, tokens: { [v.slug]: token } }, 'node-mac');
  assert.equal(sl.getLoginGrant(g2.id)!.state, 'active');
  // A computer that is not set up approves nothing.
  const g3 = ask();
  await lom.onMacLoginsEvent(P, { t: 'logins-local', id: g3.id, rev: g3.rev, ok: true, tokens: { [v.slug]: token } }, 'node-other');
  assert.equal(sl.getLoginGrant(g3.id)!.state, 'pending');
  // Removing the PC: its boxes and copies go; the Mac keeps its own and keeps approving.
  assert.equal(sl.removeMacKey(P, { publicKey: win.publicKey }), win.publicKey);
  assert.deepEqual(sl.computersOf(P).map((m) => m.publicKey), [mac.publicKey]);
  const after = sl.vaultsOf(P).find((x) => x.slug === v.slug)!;
  assert.equal(after.sealedComputers!.length, 1);
  assert.ok(sl.boxFor(after.sealedComputers, mac.publicKey));
  assert.deepEqual(pw.storedVaults(P).find((x) => x.slug === v.slug)!.keepComputers!.map((b) => b.kid), [sealed.keyCode(mac.publicKey)]);
  assert.equal(sl.macAskOf(g3, win.publicKey), null);
  await lom.onMacLoginsEvent(P, { t: 'logins-local', id: g3.id, rev: g3.rev, ok: true, tokens: { [v.slug]: token } }, 'node-pc');
  assert.equal(sl.getLoginGrant(g3.id)!.state, 'pending', 'the removed PC approves nothing');
  await lom.onMacLoginsEvent(P, { t: 'logins-local', id: g3.id, rev: g3.rev, ok: true, tokens: { [v.slug]: token } }, 'node-mac');
  assert.equal(sl.getLoginGrant(g3.id)!.state, 'active');
  // A vault made now is sealed to the Mac alone.
  const v2 = pw.createVault(P, { name: 'Shop', level: 'approval' });
  assert.deepEqual(sl.vaultsOf(P).find((x) => x.slug === v2.slug)!.sealedComputers!.map((b) => b.kid), [sealed.keyCode(mac.publicKey)]);
  // The overview names each computer with its platform and check (the phone apps read it).
  assert.deepEqual(sl.overview(P).computers.map((c) => [c.platform, c.presence]), [['mac', 'touchid']]);
});

test('the one computer of before several computers moves into the list once, and old fields are read until the removal date', () => {
  const k = key();
  const box = sealed.seal(k.pub, 'tok', sealed.aadFor('release', 'old', 'bank'));
  const cfg = { mac: { publicKey: k.pub, host: 'olds-mac', requestedAt: 1, at: 2 }, vaults: [{ slug: 'bank', name: 'Bank', account: 'x', tier: 'request' as const, addedAt: 1, sealedMac: box }] };
  assert.equal(sl.migrateComputers(cfg as never), true);
  assert.deepEqual((cfg as { computers?: { publicKey: string }[] }).computers!.map((m) => m.publicKey), [k.pub]);
  assert.equal((cfg as { mac?: unknown }).mac, undefined);
  assert.deepEqual((cfg.vaults[0] as { sealedComputers?: unknown[] }).sealedComputers, [box]);
  assert.equal((cfg.vaults[0] as { sealedMac?: unknown }).sealedMac, undefined);
  // Again: nothing changes, nothing is added twice.
  assert.equal(sl.migrateComputers(cfg as never), false);
  assert.equal((cfg as { computers?: unknown[] }).computers!.length, 1);
  // Both old fields at once with the new ones (a file written by an older and a newer service): no duplicates.
  const both = { mac: { publicKey: k.pub, host: 'x', requestedAt: 1, at: 2 }, computers: [{ publicKey: k.pub, host: 'x', requestedAt: 1, at: 2 }], vaults: [{ slug: 'bank', name: 'Bank', account: 'x', tier: 'request' as const, addedAt: 1, sealedMac: box, sealedComputers: [box] }] };
  sl.migrateComputers(both as never);
  assert.equal(both.computers.length, 1);
  assert.equal(both.vaults[0].sealedComputers.length, 1);
  // The keep copies of Dreamshift's own vaults the same way.
  const stored = { keepMac: box } as { keepMac?: unknown; keepComputers?: unknown[] };
  assert.equal(pw.migrateKeep(stored as never), true);
  assert.deepEqual(stored.keepComputers, [box]);
  assert.equal(pw.migrateKeep(stored as never), false);
  // The removal date is in the code; after it the old fields are dropped, not read.
  assert.equal(new Date(sl.COMPUTERS_COMPAT_UNTIL).toISOString().slice(0, 10), '2027-06-30');
  const late = { mac: { publicKey: k.pub, host: 'x', requestedAt: 1, at: 2 }, vaults: [] };
  sl.migrateComputers(late as never, sl.COMPUTERS_COMPAT_UNTIL + 1);
  assert.equal((late as { computers?: unknown }).computers, undefined);
  assert.equal((late as { mac?: unknown }).mac, undefined);
});
