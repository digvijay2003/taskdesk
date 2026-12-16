// The approval card offers "Approve with Touch ID" only when a computer can show the request now (`onMac` of
// routes/sitelogins.ts openRequests, `macCanAsk` in loginsonmac.ts): connected, and its hello names what the request
// needs (`logins-ask`; a sealed connector's sign-in also `logins-mint`, connseal.test.ts). Otherwise the click only answered
// "Your computer is not connected or cannot approve this: use the phone". Fake keys and a fake channel only.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createECDH } from 'node:crypto';

process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macaskcard-'));
process.env.TASKDESK_SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macaskcard-secrets-'));
const sl = await import('./sitelogins.ts');
const pw = await import('./pwstore.ts');
const lom = await import('./loginsonmac.ts');
const mc = await import('./macchannel.ts');
const { _openRequests } = await import('./routes/sitelogins.ts');

const keepAlive = setInterval(() => {}, 1000);
after(() => clearInterval(keepAlive));

const pub = () => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  return e.getPublicKey().toString('base64');
};
/** The computer's channel as the service sees it: connected, its hello's caps. */
const connect = (person: string, node: string, caps: string[]) => {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (s: string) => void sent.push(JSON.parse(s)) };
  const map = mc._test.conns.get(person) ?? new Map();
  map.set(node, { ready: true, info: { caps }, ws, node: { id: node, name: node } } as never);
  mc._test.conns.set(person, map);
  return sent;
};
const onMacOf = (person: string, id: string) => _openRequests(person).find((r) => r.id === id)?.onMac;

test('a login request: Touch ID only while the computer is connected and asks for logins', () => {
  const P = 'una';
  lom._setGuardOn(() => true);
  sl.registerComputerKey(P, { publicKey: pub(), host: 'una-mac', bound: true, node: 'n1' }, false, 1_000);
  const v = pw.createVault(P, { name: 'Keys (asks you)', level: 'approval' });
  const it = pw.putItem(P, v.slug, { title: 'example', urls: ['example.com'], username: 'una', password: ['fake', 'pw', '1'].join('-') });
  const g = sl.requestLogin({ person: P, taskId: 't1', taskTitle: 'Mail', reason: 'Read mail', site: 'example.com', host: 'example.com', vaults: [v.slug], item: { vault: v.slug, id: it.id, title: 'example' } }).grant;
  assert.equal(onMacOf(P, g.id), false, 'computer offline: the card says phone, no dead Touch ID button');
  assert.equal(lom.askOnMac(g), false);
  const sent = connect(P, 'n1', ['logins-ask']);
  assert.equal(onMacOf(P, g.id), true);
  assert.equal(lom.askOnMac(g), true, 'what the card offers is what the click does');
  assert.equal(sent.at(-1)?.t, 'logins-ask');
});
