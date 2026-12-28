// Website logins approved on the Mac (docs/logins.md, "On the Mac"): adding the Mac (only the logins key the pairing's
// one code covered, signed by that pairing's iPhone key, with the copies the phone sealed itself), the pairing code, sealing to both keys, first approval wins, deny wins over a later
// approval, the Mac's end (its dialog queue, a newer revision, dismiss) and the login_list site filter. Fake keys,
// fake 1Password, a fake helper: no real secret anywhere.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH, generateKeyPairSync, sign } from 'node:crypto';
import { _setLang } from './macprompt.ts';

// The Touch ID sheet's words follow the computer's language; these tests read the English ones.
_setLang('en');

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loginsmac-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loginsmac-secrets-'));
const helperFile = path.join(process.env.TASKDESK_DATA, 'taskdesk-logins');
fs.writeFileSync(helperFile, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
process.env.TASKDESK_LOGINS_HELPER = helperFile;
process.env.TASKDESK_LOGINS_KEY_FILE = path.join(process.env.TASKDESK_DATA, 'logins-key.json');
const sl = await import('./sitelogins.ts');
const sealed = await import('./sealed.ts');
const onMac = await import('./loginsonmac.ts');
const mac = await import('./loginsmac.ts');
const sig = await import('./macguardsig.ts');
const flow = await import('./loginflow.ts');
const { until } = await import('./testuntil.ts');

const keep = setInterval(() => {}, 1000);
after(() => clearInterval(keep));

const key = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { pub: e.getPublicKey().toString('base64'), priv: e.getPrivateKey() };
};
const phone = key();
const macKey = key();
/** The iPhone's Mac guard key (ECDSA P-256, as MacGuard.swift signs). */
const guardKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const j = publicKey.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(j.x!, 'base64url'), Buffer.from(j.y!, 'base64url')]).toString('base64');
  return { pub, sign: (text: string) => sign('sha256', Buffer.from(text, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64') };
};
const phoneGuard = guardKey();
const TOKEN = `ops_${'R'.repeat(60)}`;
const PASSWORD = ['fake', 'mac', 'pass', '3'].join('-');
const VAULT = 'Privat (auf Anfrage)';
const SLUG = sl.slugOf(VAULT);
const ITEM = 'ccccccccccbank0001';
const fakeOp: import('./onepass.ts').OpRunner = async (token, args) => {
  if (token !== TOKEN) throw new Error("1Password: You don't have access to this vault.");
  if (args[0] === 'item' && args[1] === 'get') return JSON.stringify({ id: ITEM, title: 'Bank', category: 'LOGIN', urls: [{ primary: true, href: 'https://banking.mybank.de' }], fields: [{ id: 'password', type: 'CONCEALED', purpose: 'PASSWORD', value: PASSWORD }] });
  if (args[0] === 'item' && args[1] === 'list') return JSON.stringify([{ id: ITEM, title: 'Bank', category: 'LOGIN', urls: [{ primary: true, href: 'https://banking.mybank.de' }] }]);
  throw new Error('unexpected');
};
onMac._setRun(fakeOp);
let guard = true;
onMac._setGuardOn(() => guard);
const aad = sealed.aadFor('release', 'alice', SLUG);

function setup(withMac = true) {
  sl._reset();
  sl.setPhoneKey('alice', phone.pub, undefined);
  sl.putVault('alice', { name: VAULT, account: 'x', tier: 'request', sealed: sealed.seal(phone.pub, TOKEN, aad), tokenHash: sl.tokenHashOf(TOKEN), index: [{ id: ITEM, title: 'Bank', hosts: ['banking.mybank.de'] }] });
  if (withMac) {
    // The pairing's code covered the Mac's logins key; then the phone opens its own copy and seals it to that key
    // (what MacView.swift does right after the pairing, one Face ID).
    sl.notePairing('alice', { phoneKey: phoneGuard.pub, loginsKey: macKey.pub, host: 'alices-mac' });
    const box = sl.phoneView('alice').macSeal[SLUG]!;
    const t = sealed.open(phone.priv, phone.pub, box, aad);
    const text = sl.macKeyText(macKey.pub);
    sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: { [SLUG]: sealed.seal(macKey.pub, t, aad) } });
  }
}
const ask = (taskId = 't1') => sl.requestLogin({ person: 'alice', taskId, taskTitle: 'Statement', reason: 'Download the statement', site: 'mybank.de', host: 'banking.mybank.de', vaults: [SLUG], item: { vault: SLUG, id: ITEM, title: 'Bank' } }).grant;
const macOpens = (g: import('./sitelogins.ts').LoginGrant) => {
  const a = sl.macAskOf(g)!;
  return { a, tokens: Object.fromEntries(Object.entries(a.sealed).map(([s, box]) => [s, sealed.open(macKey.priv, macKey.pub, box, sealed.aadFor('release', a.person, s))])) };
};
const phoneOpens = (g: import('./sitelogins.ts').LoginGrant) => ({ [SLUG]: sealed.open(phone.priv, phone.pub, sl.vaultsOf('alice')[0].sealed!, aad) });

test('the pairing code binds the phone key, the Mac logins key and both nonces', () => {
  const n = Buffer.alloc(16, 7).toString('base64');
  const m = Buffer.alloc(16, 5).toString('base64');
  assert.ok(sig.isPairNonce(n));
  assert.ok(!sig.isPairNonce('short'));
  assert.ok(sig.isPairCommit(sig.pairCommit(phoneGuard.pub, n)));
  const c = sig.pairCode(phoneGuard.pub, macKey.pub, n, m);
  assert.match(c, /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.notEqual(sig.pairCode(phoneGuard.pub, key().pub, n, m), c, 'another Mac key, another code');
  assert.notEqual(sig.pairCode(guardKey().pub, macKey.pub, n, m), c, 'another phone key, another code');
  assert.notEqual(sig.pairCode(phoneGuard.pub, macKey.pub, Buffer.alloc(16, 8).toString('base64'), m), c, 'another nonce, another code');
  assert.notEqual(sig.pairCode(phoneGuard.pub, macKey.pub, n, n), c, "another Mac nonce, another code");
  assert.notEqual(sig.pairCode(phoneGuard.pub, null, n, m), c);
});

test('adding the Mac: only the key the pairing covered, only signed by that pairing\'s iPhone, copies sealed to that key', () => {
  setup(false);
  const text = sl.macKeyText(macKey.pub);
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: {} }), /Pair this phone/);
  // A v1 pairing (an older iPhone or Mac) names no logins key: nothing to add.
  sl.notePairing('alice', { phoneKey: phoneGuard.pub, loginsKey: null, host: 'alices-mac' });
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: {} }), /Pair this phone/);
  sl.notePairing('alice', { phoneKey: phoneGuard.pub, loginsKey: macKey.pub, host: 'alices-mac' });
  assert.deepEqual(sl.overview('alice').macToAdd, { host: 'alices-mac', label: 'alices-mac' });
  const other = key();
  // A key the pairing did not cover (an agent on the Mac, or the server, swapped one in) is refused, even signed.
  assert.throws(() => sl.setMacKey('alice', { publicKey: other.pub, text: sl.macKeyText(other.pub), signature: phoneGuard.sign(sl.macKeyText(other.pub)), sealed: {} }), /not the logins key/);
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text: sl.macKeyText(other.pub), signature: phoneGuard.sign(sl.macKeyText(other.pub)), sealed: {} }), /does not name/);
  // Only the paired iPhone's signature: not a made-up one, not another key's.
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: 'x'.repeat(80), sealed: {} }), /Not signed/);
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: guardKey().sign(text), sealed: {} }), /Not signed/);
  // A copy sealed to another key (a server that swapped the key) is refused, and nothing changes.
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: { [SLUG]: sealed.seal(other.pub, TOKEN, aad) } }), /not sealed to this Mac key/);
  assert.equal(sl.overview('alice').mac, null);
  // The phone's JSON may escape "/" as "\/": the parsed text counts.
  const escaped = sl.macKeyText(macKey.pub).replace(/\//g, '\\/');
  assert.ok(sealed.isMacKeyText(escaped, macKey.pub));
  assert.ok(!sealed.isMacKeyText(JSON.stringify({ key: macKey.pub, kind: 'logins-mac-key', v: 1, extra: 1 }), macKey.pub));
  const m = sl.setMacKey('alice', { publicKey: macKey.pub, text: escaped, signature: phoneGuard.sign(escaped), sealed: { [SLUG]: sealed.seal(macKey.pub, TOKEN, aad) } });
  assert.equal(m.host, 'alices-mac');
  const o = sl.overview('alice');
  assert.equal(o.mac?.code, sealed.keyCode(macKey.pub));
  assert.equal(o.macToAdd, null);
  assert.equal(o.vaults[0].sealedMac, true);
  assert.ok(!JSON.stringify(o).includes(TOKEN));
  // A new setup run of the vault without a Mac copy drops the old copy (it would hold the old token).
  sl.putVault('alice', { name: VAULT, account: 'x', tier: 'request', sealed: sealed.seal(phone.pub, TOKEN, aad), tokenHash: sl.tokenHashOf(TOKEN) });
  assert.equal(sl.overview('alice').vaults[0].sealedMac, false);
  assert.equal(sl.macAskOf(ask()), null, 'without a Mac copy only the iPhone can approve');
  // The setup seals to both: a Mac copy must fit the Mac key.
  assert.throws(() => sl.putVault('alice', { name: VAULT, account: 'x', tier: 'request', sealed: sealed.seal(phone.pub, TOKEN, aad), sealedMac: sealed.seal(other.pub, TOKEN, aad), tokenHash: sl.tokenHashOf(TOKEN) }), /computer copy/);
  sl.putVault('alice', { name: VAULT, account: 'x', tier: 'request', sealed: sealed.seal(phone.pub, TOKEN, aad), sealedMac: sealed.seal(macKey.pub, TOKEN, aad), tokenHash: sl.tokenHashOf(TOKEN) });
  assert.equal(sl.overview('alice').vaults[0].sealedMac, true);
  assert.ok(sl.removeMacKey('alice'));
  assert.equal(sl.overview('alice').mac, null);
  assert.equal(sl.overview('alice').vaults[0].sealedMac, false);
  // Removed on purpose: the iPhone is not asked again, and only a new pairing adds it back.
  assert.equal(sl.overview('alice').macToAdd, null);
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: {} }), /Pair this phone/);
});

test('approved on the Mac: the Mac opens its copy, the grant is active, the iPhone cannot approve again', async () => {
  setup();
  const g = ask();
  const { a, tokens } = macOpens(g);
  assert.equal(a.items[0].vault, VAULT);
  assert.ok(!JSON.stringify(a).includes(TOKEN));
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: a.rev, ok: true, tokens });
  const now = sl.getLoginGrant(g.id)!;
  assert.equal(now.state, 'active');
  assert.equal(now.by, 'mac');
  await assert.rejects(sl.approveLogin('alice', g.id, phoneOpens(g), g.rev, fakeOp), /active already/);
  assert.ok(!fs.readFileSync(sl._file, 'utf8').includes(TOKEN) && !fs.readFileSync(sl._file, 'utf8').includes(PASSWORD));
});

test('first approval wins: the iPhone first, the Mac later changes nothing', async () => {
  setup();
  const g = ask();
  const { a, tokens } = macOpens(g);
  await sl.approveLogin('alice', g.id, phoneOpens(g), g.rev, fakeOp);
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: a.rev, ok: false });
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: a.rev, ok: true, tokens });
  assert.equal(sl.getLoginGrant(g.id)!.state, 'active');
  assert.equal(sl.getLoginGrant(g.id)!.by, 'phone');
});

test('deny wins: a deny on the Mac beats a later approval on the iPhone, also one that is still fetching', async () => {
  setup();
  const g = ask();
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: g.rev, ok: false });
  assert.equal(sl.getLoginGrant(g.id)!.state, 'denied');
  assert.equal(sl.getLoginGrant(g.id)!.by, 'mac');
  await assert.rejects(sl.approveLogin('alice', g.id, phoneOpens(g), g.rev, fakeOp), /denied already/);
  // The iPhone approves, the fetch is slow, the Mac denies meanwhile: nothing stays.
  const g2 = ask('t2');
  let release!: () => void;
  const slow: import('./onepass.ts').OpRunner = (t, args) => new Promise((r) => (release = () => r(fakeOp(t, args))));
  const p = sl.approveLogin('alice', g2.id, phoneOpens(g2), g2.rev, slow);
  await new Promise((r) => setTimeout(r, 20));
  sl.denyLogin('alice', g2.id, 'mac');
  release();
  assert.equal((await p).state, 'denied');
  assert.equal(sl.approvedItems('t2', 'mybank.de').length, 0);
});

test('the Mac cannot approve with anything but the real token, nor for another person or an old revision', async () => {
  setup();
  const g = ask();
  await onMac.onMacLoginsEvent('bob', { t: 'logins-local', id: g.id, rev: g.rev, ok: false });
  assert.equal(sl.getLoginGrant(g.id)!.state, 'pending', "another person's Mac changes nothing");
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: g.rev + 1, ok: true, tokens: macOpens(g).tokens });
  assert.equal(sl.getLoginGrant(g.id)!.state, 'pending', 'an old or wrong revision is refused');
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: g.rev, ok: true, tokens: { [SLUG]: `ops_${'X'.repeat(60)}` } });
  assert.equal(sl.getLoginGrant(g.id)!.state, 'ended', 'a made-up token opens nothing');
  assert.equal(sl.approvedItems('t1', 'mybank.de').length, 0);
});

test("the Mac's end: one dialog at a time, a newer revision replaces it, dismiss closes it, tokens only to the channel", async () => {
  const shown: { args: string[]; input: Record<string, unknown> }[] = [];
  const answers: Record<string, unknown>[] = [];
  let finish: ((v: Record<string, unknown>) => void) | null = null;
  mac._setNotify(() => {});
  mac._setHelper((args, input) => {
    shown.push({ args, input: JSON.parse(input ?? '{}') });
    return new Promise((r) => (finish = r));
  });
  const box = sealed.seal(macKey.pub, TOKEN, aad);
  const req = (id: string, rev = 1) => ({ t: 'logins-ask', id, rev, person: 'alice', taskTitle: 'Statement', reason: 'Download', sites: ['mybank.de'], items: [{ title: 'Bank', host: 'banking.mybank.de', vault: VAULT }], minutes: 120, sealed: { [SLUG]: box }, vaultNames: { [SLUG]: VAULT } });
  assert.equal(mac.loginsAskHere({ ...req('login_aaaaaaaaaaaa'), sealed: {} }, (a) => answers.push(a)), false, 'nothing to open: no dialog');
  assert.equal(mac.loginsAskHere({ ...req('evil'), id: '../x' }, (a) => answers.push(a)), false);
  assert.ok(mac.loginsAskHere(req('login_aaaaaaaaaaaa'), (a) => answers.push(a)));
  assert.ok(mac.loginsAskHere(req('login_bbbbbbbbbbbb'), (a) => answers.push(a)));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(shown.length, 1, 'one dialog at a time');
  assert.equal(String(shown[0].input.title), 'Dreamshift: sign you in to mybank.de?');
  assert.match(String(shown[0].input.info), /^Bank\nStatement · 2 h · Privat/);
  assert.deepEqual(mac._state(), { queue: ['login_bbbbbbbbbbbb'], showing: 'login_aaaaaaaaaaaa' });
  // A newer revision of the shown request replaces its dialog.
  assert.ok(mac.loginsAskHere(req('login_aaaaaaaaaaaa', 2), (a) => answers.push(a)));
  await new Promise((r) => setTimeout(r, 10));
  // The iPhone answered b first: its dialog never shows.
  mac.loginsDismissHere('login_bbbbbbbbbbbb');
  await new Promise((r) => setTimeout(r, 10));
  const last = shown[shown.length - 1];
  assert.equal(last.args[0], 'open');
  finish!({ ok: true, tokens: { [SLUG]: TOKEN, other: 'x' } });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(answers as unknown[], [{ id: 'login_aaaaaaaaaaaa', rev: 2, ok: true, tokens: { [SLUG]: TOKEN } }], 'only the asked vaults, the newest revision');
  assert.deepEqual(mac._state(), { queue: [], showing: null });
  // Deny in the dialog.
  assert.ok(mac.loginsAskHere(req('login_cccccccccccc'), (a) => answers.push(a)));
  await new Promise((r) => setTimeout(r, 10));
  finish!({ ok: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(answers[1], { id: 'login_cccccccccccc', rev: 1, ok: false });
});

test('login_list: a site filter lists its subdomains too (stripe.com → dashboard.stripe.com), never lookalikes', async () => {
  setup(false);
  sl.putVault('alice', { name: 'Server Prod (Freigabe)', account: 'x', tier: 'request', sealed: sealed.seal(phone.pub, TOKEN, sealed.aadFor('release', 'alice', 'server-prod-freigabe')), tokenHash: sl.tokenHashOf(TOKEN), index: [
    { id: 'dddddddddddstripe1', title: 'Stripe', hosts: ['dashboard.stripe.com'] },
    { id: 'dddddddddddevil001', title: 'Evil', hosts: ['stripe.com.evil.io'] },
  ] });
  const deps = { tab: async () => null, fill: async () => ({}) as never, run: fakeOp };
  const ctx = { person: 'alice', taskId: 't1', taskTitle: 'x', name: 'Alice' };
  const r = await flow.loginList(ctx, 'stripe.com', deps);
  assert.match(r.text, /Stripe \(dashboard\.stripe\.com\)/);
  assert.doesNotMatch(r.text, /Evil/);
  assert.match((await flow.loginList(ctx, 'https://dashboard.stripe.com/login', deps)).text, /Stripe/);
  assert.doesNotMatch((await flow.loginList(ctx, 'mybank.de', deps)).text, /Stripe/);
});

test('review fixes: a Mac deny wins over an iPhone approval still fetching; a removed Mac or one without guard approves nothing; a deny of "Add" keeps the Mac', async () => {
  setup();
  const g = ask();
  let release!: () => void;
  const slow: import('./onepass.ts').OpRunner = (t, args) => new Promise((r) => (release = () => r(fakeOp(t, args))));
  const p = sl.approveLogin('alice', g.id, phoneOpens(g), g.rev, slow);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sl.getLoginGrant(g.id)!.state, 'approving');
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: g.rev, ok: false });
  release();
  assert.equal((await p).state, 'denied');
  // Without the Mac guard the Mac neither gets asked nor approves.
  const g2 = ask('t3');
  const { a, tokens } = macOpens(g2);
  guard = false;
  assert.equal(onMac.askOnMac(g2), false);
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g2.id, rev: a.rev, ok: true, tokens });
  assert.equal(sl.getLoginGrant(g2.id)!.state, 'pending');
  guard = true;
  // Removed: a dialog shown before approves nothing.
  sl.removeMacKey('alice');
  await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g2.id, rev: a.rev, ok: true, tokens });
  assert.equal(sl.getLoginGrant(g2.id)!.state, 'pending');
  // A new pairing that covers another logins key drops the old Mac key and its copies; unpairing drops everything.
  setup();
  sl.notePairing('alice', { phoneKey: phoneGuard.pub, loginsKey: macKey.pub, host: 'alices-mac' });
  assert.equal(sl.overview('alice').mac?.code, sealed.keyCode(macKey.pub), 'the same key stays');
  sl.notePairing('alice', { phoneKey: phoneGuard.pub, loginsKey: key().pub, host: 'new-mac' });
  assert.equal(sl.overview('alice').mac, null);
  assert.equal(sl.overview('alice').vaults[0].sealedMac, false);
  setup();
  sl.removeMacKey('alice', { pairing: true });
  assert.equal(sl.overview('alice').mac, null);
  assert.equal(sl.pairingOf('alice'), undefined);
  const text = sl.macKeyText(macKey.pub);
  assert.throws(() => sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: {} }), /Pair this phone/);
  setup();
  // The Mac's dialog must name every vault it would open.
  const ask2 = sl.macAskOf(ask('t4'))!;
  assert.deepEqual(ask2.vaultNames, { [SLUG]: VAULT });
  assert.equal(mac.readAsk({ ...ask2, vaultNames: {} }), null);
  assert.match(mac.askText(mac.readAsk(ask2)!).info, /Privat \(auf Anfrage\) · 1Password$/);
  // A connector's key: no site to type into, so the sheet says what it is and never names the server browser.
  const keyText = mac.askText(mac.readAsk({ ...ask2, kind: 'secret', sites: ['google-work (read and write)'], reason: 'batch_modify_gmail_message_labels (thread_ids: 4 items)', minutes: 30 })!);
  assert.equal(keyText.title, 'Dreamshift: let an agent use google-work (read and write)?');
  assert.match(keyText.info, / · 30 min · Privat \(auf Anfrage\) · 1Password$/);
  assert.doesNotMatch(keyText.info, /server browser|\(\w[^)]*\([^)]*\)\)/);
  // A vault renamed after its setup keeps its slug: the dialog shows the new name with the slug it really opens.
  const renamed = mac.readAsk({ ...ask2, vaultNames: { [SLUG]: 'Work' } })!;
  assert.deepEqual(renamed.vaultNames, { [SLUG]: `Work (${SLUG})` });
});

test('a key bound to the signed helper approves without the Computer guard; a key in the key file does not; linking keeps it bound', async () => {
  setup();
  guard = false;
  try {
    // Unbound (added by the phone at the pairing, or a helper built on the computer): nothing without the guard.
    const g = ask('t5');
    const { a, tokens } = macOpens(g);
    await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: a.rev, ok: true, tokens });
    assert.equal(sl.getLoginGrant(g.id)!.state, 'pending');
    assert.equal(onMac.macTrusted('alice'), false);
    // The computer sets itself up with the signed helper: the same key, now known as bound.
    sl.registerComputerKey('alice', { publicKey: macKey.pub, host: 'alices-mac', bound: true });
    assert.equal(sl.macKeyOf('alice')!.bound, true);
    assert.equal(onMac.macTrusted('alice'), true);
    // The phone signs the key again (a new pairing that covers the same key): it stays bound.
    const text = sl.macKeyText(macKey.pub);
    sl.setMacKey('alice', { publicKey: macKey.pub, text, signature: phoneGuard.sign(text), sealed: {} });
    assert.equal(sl.macKeyOf('alice')!.bound, true);
    await onMac.onMacLoginsEvent('alice', { t: 'logins-local', id: g.id, rev: a.rev, ok: true, tokens });
    assert.equal(sl.getLoginGrant(g.id)!.state, 'active');
    // A helper that does not say bound never takes it away for the same key, and a new key starts unbound.
    sl.registerComputerKey('alice', { publicKey: macKey.pub, host: 'alices-mac' });
    assert.equal(sl.macKeyOf('alice')!.bound, true);
    sl.registerComputerKey('alice', { publicKey: key().pub, host: 'alices-mac' }, true);
    assert.equal(sl.macKeyOf('alice')!.bound, undefined);
    assert.equal(onMac.macTrusted('alice'), false);
  } finally {
    guard = true;
  }
});

test('the helper: the signed bundle is preferred over the one built here; logins-bind only when the helper can bind', async () => {
  const saved = process.env.TASKDESK_LOGINS_HELPER;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-home-'));
  const savedHome = process.env.HOME;
  try {
    delete process.env.TASKDESK_LOGINS_HELPER;
    process.env.HOME = home;
    fs.mkdirSync(path.join(home, '.taskdesk', 'bin'), { recursive: true });
    fs.writeFileSync(path.join(home, '.taskdesk', 'bin', 'taskdesk-logins'), '', { mode: 0o755 });
    assert.equal(mac.loginsHelperPath(), path.join(home, '.taskdesk', 'bin', 'taskdesk-logins'));
    const signed = mac.signedHelperPath();
    fs.mkdirSync(path.dirname(signed), { recursive: true });
    fs.writeFileSync(signed, '', { mode: 0o755 });
    assert.equal(mac.loginsHelperPath(), signed);
    // What the helper's `pubkey` says decides, not the path (an ad hoc signed bundle has no keychain group).
    mac._setHelper(async (args) => (args[0] === 'pubkey' ? { publicKey: null, bound: false, canBind: false } : { ok: false }));
    assert.equal(await mac.refreshBind(), false);
    assert.equal(mac.canBindHere(), false);
    mac._setHelper(async (args) => (args[0] === 'pubkey' ? { publicKey: null, bound: false, canBind: true } : { ok: false }));
    assert.equal(await mac.refreshBind(), true);
    assert.equal(mac.canBindHere(), true);
  } finally {
    process.env.HOME = savedHome;
    if (saved === undefined) delete process.env.TASKDESK_LOGINS_HELPER;
    else process.env.TASKDESK_LOGINS_HELPER = saved;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a sealed connector on the Mac: one Touch ID opens its vault for this Mac's own use, the Mac claims, refreshes and hands over only the access token", async () => {
  const cm = (await import('node:module')).createRequire(import.meta.url)('../electron/connmint.cjs');
  const calls: string[] = [];
  mac._setMintFetch((async (_u: string, init: { body: string }) => {
    calls.push(new URLSearchParams(init.body).get('refresh_token')!);
    return { ok: true, status: 200, json: async () => ({ access_token: `AT-${calls.length}`, expires_in: 3600 }) };
  }) as unknown as typeof fetch);
  mac._setNotify(() => {});
  const shown: Record<string, unknown>[] = [];
  // The helper as native/loginskey.swift: `keep` boxes open for "keep" only, printed as `kept`.
  let keepsHere = false;
  mac._setHelper(async (args, input) => {
    if (args[0] === 'pubkey') return { publicKey: macKey.pub, bound: true, canBind: true, ...(keepsHere ? { keep: true } : {}) };
    const req = JSON.parse(input ?? '{}');
    shown.push(req);
    const kept = Object.fromEntries(Object.entries((req.keep ?? {}) as Record<string, import('./sealed.ts').Sealed>).map(([slug, b]) => [slug, sealed.open(macKey.priv, macKey.pub, b, sealed.aadFor('keep', 'alice', slug))]));
    return { ok: true, tokens: {}, kept };
  });
  const v = key();
  const vk = Buffer.alloc(32);
  v.priv.copy(vk, 32 - v.priv.length);
  const token = `tdv_${Buffer.from(JSON.stringify({ p: 'alice', v: 'connector-sign-ins', k: vk.toString('base64url') })).toString('base64url')}`;
  const item = 'b'.repeat(26);
  const bundle = { v: 1, mint: { kind: 'oauth', tokenUrl: 'https://login.provider.example/token', clientId: 'cid', refreshToken: 'RT-1' } };
  const ask = { t: 'logins-ask', id: 'login_dddddddddddd', rev: 1, person: 'alice', taskTitle: 'Mail triage', reason: 'search_mail', sites: ['gmail (read only)'], items: [], minutes: 30, sealed: {}, vaultNames: {}, kind: 'secret', mint: { vault: 'connector-sign-ins', item, name: 'gmail sign-in', box: sealed.seal(v.pub, JSON.stringify(bundle), cm.fieldAad('alice', 'connector-sign-ins', item, 'value')), keep: sealed.seal(macKey.pub, token, sealed.aadFor('keep', 'alice', 'connector-sign-ins')) } };
  const sent: Record<string, unknown>[] = [];
  const send = (m: Record<string, unknown>) => void sent.push(m);
  // A helper from before (no `keep`): the hello has no logins-mint and no such dialog shows.
  await mac.refreshBind();
  assert.equal(mac.canMintHere(), false);
  assert.equal(mac.loginsAskHere(ask, () => assert.fail('answered'), send), false);
  keepsHere = true;
  await mac.refreshBind();
  assert.equal(mac.canMintHere(), true);
  assert.ok(mac.loginsAskHere(ask, () => assert.fail('a plain answer'), send));
  const claim = await until('the claim', () => sent.find((m) => m.t === 'logins-claim'));
  assert.equal(claim.id, 'login_dddddddddddd');
  assert.match(String(shown[0].info), /refreshes the sign-in itself/);
  assert.equal(calls.length, 0);
  assert.ok(mac.loginsMintHere({ t: 'logins-claimed', id: 'login_dddddddddddd', ok: true }, send));
  const local = await until('the answer', () => sent.find((m) => m.t === 'logins-local'));
  assert.equal((local.mint as { minted: { accessToken: string } }).minted.accessToken, 'AT-1');
  assert.ok(!JSON.stringify(sent).includes('RT-1'), 'the refresh token stays on the Mac');
  mac.loginsMintHere({ t: 'logins-remint', id: 'login_dddddddddddd' }, send);
  const re = await until('the refresh', () => sent.find((m) => m.t === 'logins-minted'));
  assert.equal((re.minted as { accessToken: string }).accessToken, 'AT-2');
  mac.loginsMintHere({ t: 'logins-forget', id: 'login_dddddddddddd' }, send);
});
