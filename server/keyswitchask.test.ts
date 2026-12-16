// A computer that switched to its bound key (the one-time switch, docs/logins.md) holds no private half of its old key
// any more: requests are not shown there with the old key's boxes, and an approval from it that carries no token for
// a vault leaves the request open for the phone instead of ending it with "no token". Fake keys only.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-keyswitch-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-keyswitch-secrets-'));
const sl = await import('./sitelogins.ts');
const pw = await import('./pwstore.ts');
const lom = await import('./loginsonmac.ts');

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const key = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return { pub: e.getPublicKey().toString('base64'), priv: e.getPrivateKey() };
};

test('after the switch to the bound key: no ask with the old key, a token-less approval leaves the request open, the old key still approves nothing it cannot open', async () => {
  const P = 'ivy';
  lom._setGuardOn(() => true);
  const oldKey = key();
  const old = sl.registerComputerKey(P, { publicKey: oldKey.pub, host: 'ivy-mac' }, false, 1_000);
  // A vault that asks, sealed to the computer's key of then.
  const v = pw.createVault(P, { name: 'Keys (asks you)', level: 'approval' });
  const it = pw.putItem(P, v.slug, { title: 'google-example', urls: ['example.com'], username: 'ivy', password: ['fake', 'pw', '7'].join('-') });
  assert.ok(sl.boxFor(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers, old.publicKey));
  assert.equal(sl.keyAfterSwitch(P, old), undefined, 'one key: nothing replaced it');
  // The switch: the same computer comes back with a new bound key on its channel; the vault has no box for it yet.
  const newKey = key();
  const bound = sl.registerComputerKey(P, { publicKey: newKey.pub, host: 'ivy-mac', bound: true, node: 'node-13' }, false, 5_000);
  assert.equal(sl.keyAfterSwitch(P, old)?.publicKey, bound.publicKey);
  assert.equal(sl.keyAfterSwitch(P, bound), undefined);
  assert.equal(sl.boxFor(sl.vaultsOf(P).find((x) => x.slug === v.slug)!.sealedComputers, bound.publicKey), undefined);
  const g = sl.requestLogin({ person: P, taskId: 't-switch', taskTitle: 'Mail', reason: 'Read mail', site: 'example.com', host: 'example.com', vaults: [v.slug], item: { vault: v.slug, id: it.id, title: 'google-example' } }).grant;
  // Neither key gets a dialog: the old one is gone from the computer, the new one has no box.
  assert.equal(lom.askOnMac(g), false);
  // The computer answers anyway (a dialog from before the switch), without a token: the request stays for the phone.
  await lom.onMacLoginsEvent(P, { t: 'logins-local', id: g.id, rev: g.rev, ok: true, tokens: {} }, 'node-13');
  assert.equal(sl.getLoginGrant(g.id)!.state, 'pending');
  assert.equal(sl.getLoginGrant(g.id)!.error, undefined);
});

test('the password dialog shows only the current key in either pairing order, without hiding a second Mac', async () => {
  const { computersView } = await import('./routes/passwords.ts');
  for (const reverse of [false, true]) {
    const person = reverse ? 'bea' : 'kim';
    const old = { publicKey: key().pub, host: 'office-mac' };
    const bound = { publicKey: key().pub, host: old.host, bound: true as const, node: 'first' };
    if (reverse) sl.registerComputerKey(person, bound, false, 5000);
    sl.registerComputerKey(person, old, false, 1000);
    if (!reverse) sl.registerComputerKey(person, bound, false, 5000);
    const second = sl.registerComputerKey(person, { publicKey: key().pub, host: old.host, node: 'second' }, false, 2000);
    assert.deepEqual(computersView(person, []).map((c) => c.publicKey).sort(), [bound.publicKey, second.publicKey].sort());
  }
});
