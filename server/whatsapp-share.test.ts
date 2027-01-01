// Share this number on a shared server: the line's owner names a person and sees the code, so the code alone never
// binds a number to that person's agent. It joins only a number the person put on their own allowlist, and taking the
// number off cuts it at once. Two people (an owner and an admin guest); WhatsApp is a fake socket, nothing starts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-wa-share-'));
const data = path.join(dir, 'data');
const homes = path.join(dir, 'homes');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
for (const p of ['owner', 'guest']) fs.mkdirSync(path.join(homes, `td-${p}`), { recursive: true });
const stub = path.join(dir, 'stub');
fs.writeFileSync(stub, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
const person = (id: string, admin: boolean, port: number) => ({ id, name: id[0].toUpperCase() + id.slice(1), linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('owner', false, 7001), person('guest', true, 7002)] }));
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PEOPLE_HOME = homes;
process.env.TASKDESK_CLAUDE = stub;
process.env.TASKDESK_RUNAS_SUDO = stub;

const wa = await import('./whatsapp.ts');
const { until } = await import('./testuntil.ts');
const { isMultiplayer } = await import('./people.ts');
const { say } = await import('./channels.ts');

const LINE = '15550111'; // the number the owner linked
const OTHER = '15550999'; // a second number the owner controls
const GUEST_PHONE = '15550222'; // the guest's own WhatsApp
const jid = (n: string) => `${n}@s.whatsapp.net`;

function fakeBaileys(me: string) {
  const handlers: Record<string, (u: unknown) => void> = {};
  const sent: { to: string; text: string }[] = [];
  const config: { placeholderResendCache?: { del(k: string): unknown } } = {};
  const mock = {
    useMultiFileAuthState: async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} }),
    fetchLatestWaWebVersion: async () => ({ version: [2, 3000, 1] }),
    makeWASocket: (c: typeof config) => (Object.assign(config, c), {
      user: { id: `${me}:7@s.whatsapp.net` },
      ev: { on: (name: string, fn: (u: unknown) => void) => void (handlers[name] = fn) },
      end() {},
      logout: async () => {},
      requestPairingCode: async () => 'ABCDEFGH',
      readMessages: async () => {},
      sendMessage: async (to: string, m: { text: string }) => void sent.push({ to, text: m.text }),
    }),
    makeCacheableSignalKeyStore: (k: unknown) => k,
    Browsers: { ubuntu: () => ['Ubuntu', 'Chrome', '1'] },
    DisconnectReason: { loggedOut: 401, restartRequired: 515 },
  };
  return { mock, handlers, sent, config };
}

test('resendStore: a store like Baileys wants; every id taken out is marked resent', () => {
  const resent = wa.resendMarks();
  const store = wa.resendStore(resent, 50);
  store.set('A', { asked: true });
  assert.deepEqual(store.get('A'), { asked: true });
  store.del('A');
  store.del('never-asked');
  assert.equal(store.get('A'), undefined);
  assert.ok(resent.has('A') && resent.has('never-asked') && !resent.has('B'));
});

test('resendMarks: a flood never pushes a resent id out; past the cap everything counts as resent until it expires', () => {
  const marks = wa.resendMarks(60_000, 100);
  marks.add('forged');
  for (let i = 0; i < 100; i++) marks.add(`junk${i}`);
  assert.ok(marks.has('forged'));
  assert.ok(marks.has('anything-else'), 'flooded: fail closed');
  const old = wa.resendMarks(-1, 100);
  old.add('gone');
  assert.equal(old.has('gone'), false, 'expired');
});

const chatOf = (p: string) => {
  const d = path.join(data, 'whatsapp', p, 'chat');
  return fs.existsSync(d) ? fs.readdirSync(d).flatMap((f) => fs.readFileSync(path.join(d, f), 'utf8').trim().split('\n')) : [];
};

test('whoWrites: a code or a guest entry reaches the guest only from a number on their own allowlist', () => {
  const cfg = { allow: ['15550100'], guests: { [GUEST_PHONE]: 'guest' }, invites: { 'TD-0A1B2C3D': { person: 'guest', until: Date.now() + 60_000 } } };
  const allowOf = (list: string[]) => (p: string) => (p === 'guest' ? list : []);
  assert.deepEqual(wa.whoWrites(cfg, 'owner', OTHER, 'TD-0A1B2C3D', Date.now(), allowOf([GUEST_PHONE])), null);
  assert.deepEqual(wa.whoWrites({ ...cfg, guests: { [OTHER]: 'guest' } }, 'owner', OTHER, 'hi', Date.now(), allowOf([GUEST_PHONE])), null);
  assert.deepEqual(wa.whoWrites({ ...cfg, guests: {} }, 'owner', GUEST_PHONE, 'td-0a1b2c3d', Date.now(), allowOf([GUEST_PHONE])), { person: 'guest', joined: true });
  assert.deepEqual(wa.whoWrites(cfg, 'owner', GUEST_PHONE, 'hi', Date.now(), allowOf([GUEST_PHONE])), { person: 'guest' });
  assert.deepEqual(wa.whoWrites(cfg, 'owner', GUEST_PHONE, 'hi', Date.now(), allowOf([])), null);
});

test("the owner's code sent from a number of the owner's binds nothing; the guest's own number joins; removing it cuts it", async () => {
  assert.equal(isMultiplayer(), true);
  const owner = { person: 'owner', actor: { kind: 'person', person: 'owner' } } as const;
  const guest = { person: 'guest', actor: { kind: 'person', person: 'guest' } } as const;
  wa.setAllow(owner, ['+1 555 0100']);
  wa.setAllow(guest, [`+${GUEST_PHONE}`]);
  const line = fakeBaileys(LINE);
  wa.setBaileysForTest(line.mock as never);
  let n = 0;
  const msg = (from: string, text: string) => ({ key: { id: `m${++n}`, remoteJid: jid(from), fromMe: false }, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) });
  const send = (from: string, text: string) => line.handlers['messages.upsert']({ type: 'notify', messages: [msg(from, text)] });
  // A placeholder resend as Baileys hands it over: it takes the carried message's id out of its resend store, then
  // emits the message without `requestId` (its event buffer drops it, and can merge away the phone's response).
  const forge = (from: string, text: string) => {
    const m = msg(from, text);
    line.config.placeholderResendCache!.del(m.key.id);
    line.handlers['messages.upsert']({ type: 'notify', messages: [m] });
  };
  // Messages of one line run one after the other: once the owner's own /help is answered, every message before it ran.
  const settled = async () => {
    const answered = () => line.sent.filter((s) => s.to === jid('15550100')).length;
    const was = answered();
    send('15550100', '/help');
    await until('the line ran every message before', () => answered() > was);
  };
  try {
    const linking = wa.link('owner');
    await until('the socket listens', () => line.handlers['messages.upsert']);
    line.handlers['connection.update']({ qr: 'qr' });
    await linking;
    line.handlers['connection.update']({ connection: 'open' });

    // The owner names the guest and sends the code from a second number: it says what to do, joins nothing.
    const { code } = wa.invite(owner, 'guest');
    const before = JSON.stringify(wa.readConfig('guest'));
    send(OTHER, code);
    await until('the hint went out', () => line.sent.some((s) => s.to === jid(OTHER)));
    assert.deepEqual(line.sent.filter((s) => s.to === jid(OTHER)).map((s) => s.text), [wa.JOIN_ALLOW_FIRST]);
    assert.equal(JSON.stringify(wa.readConfig('guest')), before);
    assert.deepEqual(wa.readConfig('owner').guests, {});
    assert.ok(wa.readConfig('owner').invites?.[code], 'the code stays for the guest');
    send(OTHER, '/help');
    await settled();
    assert.equal(line.sent.filter((s) => s.to === jid(OTHER)).length, 1, 'nothing reaches the guest from that number');
    assert.deepEqual(chatOf('guest'), []);

    // A resend that names the guest's own number as sender (the owner's devices could state any): joins nothing.
    forge(GUEST_PHONE, code);
    await settled();
    assert.equal(JSON.stringify(wa.readConfig('guest')), before);
    assert.deepEqual(wa.readConfig('owner').guests, {});

    // The guest sends the code from their own number (on their own allowlist): they join, their list unchanged.
    send(GUEST_PHONE, code);
    await until('welcome', () => line.sent.some((s) => s.to === jid(GUEST_PHONE) && /Welcome, Guest/.test(s.text)));
    assert.deepEqual(wa.readConfig('guest').allow, [GUEST_PHONE]);
    assert.equal(wa.readConfig('guest').line, 'owner');
    assert.deepEqual(wa.readConfig('owner').guests, { [GUEST_PHONE]: 'guest' });
    send(GUEST_PHONE, '/help');
    await until('the guest reaches their own chat', () => chatOf('guest').some((l) => l.includes('/help')));
    forge(GUEST_PHONE, 'forged turn');
    await settled();
    assert.ok(!chatOf('guest').some((l) => l.includes('forged turn')), 'a resend never reaches a guest');

    // The guest takes the number off their list: the line drops it at once, and nothing more goes out to it.
    wa.setAllow(guest, ['+1 555 0333']);
    assert.equal(wa.readConfig('guest').replyTo, null);
    assert.equal(wa.readConfig('guest').line, null);
    assert.deepEqual(wa.readConfig('owner').guests, {});
    send(GUEST_PHONE, 'still there?');
    await settled();
    assert.ok(!chatOf('guest').some((l) => l.includes('still there?')));
    const sentBefore = line.sent.length;
    await say('guest', 'A scheduled message.');
    assert.deepEqual(line.sent.slice(sentBefore), [], 'nothing of the guest goes out on the line any more');

    // Joined again, then the owner unlinks: the shares end with the number.
    wa.setAllow(guest, [`+${GUEST_PHONE}`]);
    const again = wa.invite(owner, 'guest').code;
    send(GUEST_PHONE, again);
    await until('joined again', () => wa.readConfig('guest').line === 'owner');
    await wa.unlink('owner');
    assert.deepEqual(wa.readConfig('owner').guests, {});
    assert.deepEqual(wa.readConfig('owner').invites, {});
    assert.equal(wa.readConfig('guest').line, null);
  } finally {
    await wa.unlink('owner');
    wa.setBaileysForTest(null);
  }
});

test('logged out on the phone: the shares end, and a number linked later sends the guest nothing', async () => {
  const owner = { person: 'owner', actor: { kind: 'person', person: 'owner' } } as const;
  const guest = { person: 'guest', actor: { kind: 'person', person: 'guest' } } as const;
  wa.setAllow(owner, ['+1 555 0100']);
  wa.setAllow(guest, [`+${GUEST_PHONE}`]);
  const linkAs = async (number: string) => {
    const line = fakeBaileys(number);
    wa.setBaileysForTest(line.mock as never);
    const linking = wa.link('owner');
    await until('the socket listens', () => line.handlers['messages.upsert']);
    line.handlers['connection.update']({ qr: 'qr' });
    await linking;
    line.handlers['connection.update']({ connection: 'open' });
    return line;
  };
  try {
    const line = await linkAs(LINE);
    const { code } = wa.invite(owner, 'guest');
    line.handlers['messages.upsert']({ type: 'notify', messages: [{ key: { id: 'out1', remoteJid: jid(GUEST_PHONE), fromMe: false }, message: { conversation: code }, messageTimestamp: Math.floor(Date.now() / 1000) }] });
    await until('joined', () => wa.readConfig('guest').line === 'owner');
    wa.invite(owner, 'guest'); // a second code, still open

    line.handlers['connection.update']({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });

    const later = await linkAs('15550444');
    await say('guest', 'A scheduled message.');
    assert.deepEqual(later.sent, [], 'nothing of the guest goes out on the new number');
    assert.deepEqual(wa.readConfig('owner').guests, {});
    assert.deepEqual(wa.readConfig('owner').invites, {});
    assert.equal(wa.readConfig('guest').line, null);
  } finally {
    await wa.unlink('owner');
    wa.setBaileysForTest(null);
  }
});
