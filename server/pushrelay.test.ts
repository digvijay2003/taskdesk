// The push relay path end to end: push.ts → pushrelay.ts → the relay Worker (push-relay/src/index.js, in memory) →
// a fake Apple and a fake Google. Apple must see only the fixed text and a blob that opens to exactly what push.ts meant
// to send; Google only a data message with that blob. Also the vectors the phones' tests open (server/pushseal.cases.json:
// ios DreamshiftTests/PushSealTests.swift and android PushSealTest.kt, which also opens server/pushseal.fcm.cases.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync, randomBytes } from 'node:crypto';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pushrelay-'));
process.env.TASKDESK_PUSH_RELAY = 'https://relay.example.com/api/taskdesk-push/v1';
delete process.env.TASKDESK_SECRET_APNS_KEY;
delete process.env.TASKDESK_APNS_KEY;
delete process.env.TASKDESK_APNS_KEY_FILE;
delete process.env.TASKDESK_SECRET_FCM_KEY;
delete process.env.TASKDESK_FCM_KEY;
delete process.env.TASKDESK_FCM_KEY_FILE;

const { forDevice, groupId, notifyTask, notifyTest, phonesOf, registerPhone, removeDevice, wantsRelay } = await import('./push.ts');
const { open, opaqueId, relayBody, seal, tokenHash, MAX_SEALED, AAD } = await import('./pushrelay.ts');
const { fcmData } = await import('./fcm.ts');
const relayMod = './../push-relay/src/index.js';
const relay = (await import(relayMod)).default as { fetch: (r: Request, env: object) => Promise<Response> };
const d1Mod = './../push-relay/fake-d1.mjs';
const { fakeD1 } = (await import(d1Mod)) as { fakeD1: () => object };

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const FCM_KEY = Buffer.from(JSON.stringify({ project_id: 'example-taskdesk', client_email: 'relay@example.com', private_key: rsa, token_uri: 'https://oauth2.example.com/token' })).toString('base64');
const relayEnv = { DB: fakeD1(), TOPIC: 'com.example.taskdesk', FCM_KEY, PAUSED: '0', APNS_KEY: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' }) as string).toString('base64'), APNS_KEY_ID: 'KEYIDXXXXX', APNS_TEAM_ID: 'TEAMIDXXXX' };
const apple: { url: string; body: { aps: Record<string, unknown>; e?: string } }[] = [];
const google: { message: { token: string; data: Record<string, string>; notification?: unknown; android: Record<string, unknown> } }[] = [];
const relayCalls: string[] = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://relay.example.com/')) {
    if (!init?.method) return relay.fetch(new Request(url), relayEnv);
    relayCalls.push(String(init?.body));
    return relay.fetch(new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' }, body: init?.body as string }), relayEnv);
  }
  if (url.startsWith('https://oauth2.example.com/')) return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 });
  if (url.startsWith('https://fcm.googleapis.com/')) {
    google.push(JSON.parse(String(init?.body)));
    return new Response('{}', { status: 200 });
  }
  apple.push({ url, body: JSON.parse(String(init?.body)) });
  return new Response('', { status: 200 });
}) as typeof fetch;

const KEY = randomBytes(32).toString('base64');
const TOKEN = 'cd'.repeat(32);
const FCM_TOKEN = `fGh1:APA91b${'Ab_-Cd9'.repeat(22)}`;
const ANDROID = { token: FCM_TOKEN, platform: 'fcm', name: 'Pixel', bundle: 'com.example.taskdesk', project: 'example-taskdesk', key: KEY };

test('the public app without an Apple key here goes through the relay; a self-built app or an Android phone does not', () => {
  const T = 'com.example.taskdesk';
  const phone = { bundle: T, key: KEY };
  const relay = { topic: T, fcm: 'example-taskdesk' };
  assert.equal(wantsRelay(phone, relay, {}), true);
  assert.equal(wantsRelay(phone, relay, { topic: T }), false); // the server has the app's own key
  assert.equal(wantsRelay({ ...phone, bundle: 'dev.taskdesk.mobile' }, relay, {}), false);
  assert.equal(wantsRelay(phone, { topic: null }, {}), false); // the relay did not answer
  assert.equal(wantsRelay({ ...phone, key: undefined }, relay, {}), false); // an older build without the extension
  assert.equal(wantsRelay(phone, relay, {}, { TASKDESK_PUSH_RELAY: 'off' }), false);
});

test("an Android phone of the relay's Firebase project goes through the relay unless this server has that project's key", () => {
  const relay = { topic: 'com.example.taskdesk', fcm: 'example-taskdesk' };
  const phone = { platform: 'fcm', project: 'example-taskdesk', key: KEY };
  assert.equal(wantsRelay(phone, relay, {}), true);
  assert.equal(wantsRelay(phone, relay, { fcmProject: 'example-taskdesk' }), false); // the server has the project's key
  assert.equal(wantsRelay({ ...phone, project: 'my-own-fork' }, relay, {}), false); // a fork's own Firebase project
  assert.equal(wantsRelay(phone, { topic: 'com.example.taskdesk', fcm: null }, {}), false); // a relay without Android
  assert.equal(wantsRelay({ ...phone, key: undefined }, relay, {}), false); // an older build without the key
  assert.equal(wantsRelay({ ...phone, project: undefined, bundle: 'com.example.taskdesk' }, relay, {}), false); // an Android phone never by bundle
});

test('register: the relay keeps the token, this server only its hash and the handle', async () => {
  const r = await registerPhone({ token: TOKEN, env: 'production', name: 'iPhone', bundle: 'com.example.taskdesk', key: KEY }, 'ann');
  assert.equal(r.configured, true);
  assert.ok(r.device.relay?.handle);
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'push-devices.json'), 'utf8'));
  assert.equal(saved[0].token, tokenHash(TOKEN));
  assert.ok(!JSON.stringify(saved).includes(TOKEN));
  // The app registers again at every start: no new sign-up at the relay.
  const before = relayCalls.length;
  await registerPhone({ token: TOKEN, env: 'production', name: 'iPhone', bundle: 'com.example.taskdesk', key: KEY }, 'ann');
  assert.equal(relayCalls.length, before);
});

test('a notification reaches Apple as "A chat needs you" plus a blob only the phone opens', async () => {
  apple.length = 0;
  relayCalls.length = 0;
  const r = await notifyTest('ann');
  assert.equal(r.sent, 1);
  assert.equal(apple.length, 1);
  const { aps, e } = apple[0].body;
  assert.deepEqual(aps.alert, { title: 'Dreamshift', body: 'A chat needs you' });
  assert.equal(aps['mutable-content'], 1);
  assert.deepEqual(open(Buffer.from(KEY, 'base64'), e!), { aps: { alert: { title: 'Dreamshift', body: 'Notifications work.' }, sound: 'default' } });
  assert.ok(!relayCalls.join('').includes('Notifications work'));
});

test('the test notification reads in the language of the app (Settings › App › Language)', async () => {
  const { saveSettings } = await import('./settings.ts');
  apple.length = 0;
  saveSettings({ language: 'de' }, null);
  try {
    assert.equal((await notifyTest(null)).sent, 1);
  } finally {
    saveSettings({ language: 'en' }, null);
  }
  assert.deepEqual(open(Buffer.from(KEY, 'base64'), apple[0].body.e!), { aps: { alert: { title: 'Dreamshift', body: 'Benachrichtigungen funktionieren.' }, sound: 'default' } });
});

test('a late failure of an old relay send keeps the registration the phone made since', async (t) => {
  const person = 'ivy';
  const phone = { token: 'c8'.repeat(32), env: 'production', bundle: relayEnv.TOPIC, key: KEY };
  const { device: before } = await registerPhone(phone, person);
  const old = before.relay!.handle;
  const fetchFromRelay = globalThis.fetch;
  let entered!: () => void;
  const sending = new Promise<void>((done) => { entered = done; });
  let answer!: () => void;
  const held = new Promise<void>((done) => { answer = done; });
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).endsWith('/send') || JSON.parse(String(init?.body)).handle !== old) return fetchFromRelay(input, init);
    entered();
    await held;
    return Response.json({ reason: 'Unregistered' }, { status: 410 });
  });
  const stale = notifyTest(person);
  try {
    await sending;
    // Meanwhile the phone signs up again and gets a new handle.
    removeDevice(phone.token);
    const { device: after } = await registerPhone(phone, person);
    assert.ok(after.relay && after.relay.handle !== old);
    answer();
    assert.equal((await stale).sent, 0);
    assert.deepEqual(phonesOf(person)[0]?.relay, after.relay);
    assert.equal((await notifyTest(person)).sent, 1);
  } finally {
    answer();
    await stale.catch(() => {});
    removeDevice(phone.token);
  }
});

test('relayBody: alerts, silent pushes, badge-only pushes, and a text too long is cut to fit', () => {
  const key = randomBytes(32);
  const alert = relayBody(key, { aps: { alert: { title: 'T', body: 'secret question' }, badge: 2, 'interruption-level': 'time-sensitive' }, taskId: 't1' }, 't1', 'alert')!;
  assert.equal(alert.type, 'alert');
  assert.equal(alert.badge, 2);
  assert.equal(alert.urgent, true);
  assert.equal(alert.collapse, opaqueId(key, 't1'));
  // Opaque: never the task id itself, and another key gives another id.
  assert.notEqual(alert.collapse, 't1');
  assert.notEqual(alert.collapse, opaqueId(randomBytes(32), 't1'));
  assert.deepEqual(relayBody(key, { aps: { badge: 4 } }, 'b', 'alert'), { type: 'badge', badge: 4 });
  assert.equal(relayBody(key, { aps: {} }, 'b', 'alert'), null);
  const bg = relayBody(key, { aps: { 'content-available': 1 }, clear: ['t1'], badge: 0 }, 'c', 'background')!;
  assert.deepEqual(open(key, bg.sealed!), { aps: { 'content-available': 1 }, clear: ['t1'], badge: 0 });
  const long = relayBody(key, { aps: { alert: { title: 'x'.repeat(1500), body: 'y'.repeat(1500) } }, answer: 'z'.repeat(900), taskId: 't' }, 't', 'alert')!;
  assert.ok(long.sealed!.length <= MAX_SEALED);
  const opened = open(key, long.sealed!) as { taskId: string; answer?: string };
  assert.equal(opened.taskId, 't');
  assert.equal(opened.answer, undefined);
  const emoji = relayBody(key, { aps: { alert: { title: 'a'.repeat(158) + '😀' + 'b'.repeat(1500), body: 'a'.repeat(58) + '😀' + 'b'.repeat(1500) } }, taskId: 't' }, 't', 'alert')!;
  const openedEmoji = open(key, emoji.sealed!) as { aps: { alert: { title: string; body: string } } };
  assert.equal(openedEmoji.aps.alert.title, 'a'.repeat(158) + '…');
  assert.equal(openedEmoji.aps.alert.body, 'a'.repeat(58) + '😀' + 'b'.repeat(99) + '…');
});

test('a wrong key does not open the blob', () => {
  const sealed = seal(randomBytes(32), { x: 1 });
  assert.throws(() => open(randomBytes(32), sealed));
});

test('unpairing signs the phone off at the relay', async () => {
  relayCalls.length = 0;
  removeDevice(TOKEN);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(relayCalls.some((c) => c.includes('"handle"') && !c.includes('"type"')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'push-devices.json'), 'utf8')).length, 0);
});

test('the vector the iPhone test opens is current', () => {
  const key = Buffer.alloc(32, 0x42);
  const nonce = Buffer.alloc(12, 0x07);
  const payload = { aps: { alert: { title: 'Fix the login', subtitle: 'Recommended: Yes', body: 'Merge the PR?' }, sound: 'default', badge: 1, 'thread-id': 't-123', category: 'td-ask-option' }, taskId: 't-123', askId: 'a-1', answer: 'Yes' };
  const want = { aad: AAD, key: key.toString('base64'), payload, sealed: seal(key, payload, nonce) };
  const file = path.join(import.meta.dirname, 'pushseal.cases.json');
  if (process.env.UPDATE_CASES === '1') fs.writeFileSync(file, `${JSON.stringify(want, null, 1)}\n`);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), want);
});

test('Android: register through the relay; the server keeps the token only as its hash', async () => {
  relayCalls.length = 0;
  // Registered before without the relay (its token in the clear): that entry goes.
  await registerPhone({ ...ANDROID, project: 'my-own-fork' }, 'ann');
  assert.ok(fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'push-devices.json'), 'utf8').includes(FCM_TOKEN));
  const r = await registerPhone(ANDROID, 'ann');
  assert.equal(r.configured, true);
  assert.ok(r.device.relay?.handle);
  assert.equal(r.device.platform, 'fcm');
  assert.equal(r.device.token, tokenHash(FCM_TOKEN));
  assert.ok(relayCalls[0].includes('"platform":"fcm"'));
  const saved = fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'push-devices.json'), 'utf8');
  assert.ok(!saved.includes(FCM_TOKEN));
  const before = relayCalls.length;
  await registerPhone(ANDROID, 'ann'); // every app start: no new sign-up
  assert.equal(relayCalls.length, before);
});

test('Android: Google gets a data message with only the blob; it opens to the FCM data map', async () => {
  google.length = 0;
  apple.length = 0;
  relayCalls.length = 0;
  const r = await notifyTest('ann');
  assert.equal(r.sent, 1);
  assert.equal(apple.length, 0);
  assert.equal(google.length, 1);
  const m = google[0].message;
  assert.equal(m.token, FCM_TOKEN);
  assert.equal(m.notification, undefined);
  assert.deepEqual(Object.keys(m.data), ['e']);
  assert.deepEqual(open(Buffer.from(KEY, 'base64'), m.data.e), { title: 'Dreamshift', body: 'Notifications work.' });
  assert.ok(!relayCalls.join('').includes('Notifications work'));
  assert.ok(!JSON.stringify(google).includes('Notifications work'));
});

test('Android relayBody: the sealed FCM map, no badge-only push, a retraction carries its task ids', () => {
  const key = randomBytes(32);
  const alert = relayBody(key, { aps: { alert: { title: 'T', body: 'secret question' }, badge: 2, category: 'td-done', 'thread-id': 't1' }, taskId: 't1' }, 't1', 'alert', 'fcm')!;
  assert.deepEqual(open(key, alert.sealed!), { title: 'T', body: 'secret question', badge: '2', category: 'td-done', thread: 't1', taskId: 't1' });
  assert.equal(alert.collapse, opaqueId(key, 't1'));
  assert.equal(relayBody(key, { aps: { badge: 4 } }, 'b', 'alert', 'fcm'), null);
  const bg = relayBody(key, { aps: { 'content-available': 1 }, clear: ['t1', 't2'], badge: 0 }, 'c', 'background', 'fcm')!;
  assert.deepEqual(open(key, bg.sealed!), { clear: 't1,t2', badge: '0' });
  const long = relayBody(key, { aps: { alert: { title: 'x'.repeat(1500), body: 'y'.repeat(1500) } }, taskId: 't' }, 't', 'alert', 'fcm')!;
  assert.ok(long.sealed!.length <= MAX_SEALED);
});

test('Android: unpairing signs the phone off at the relay', async () => {
  relayCalls.length = 0;
  removeDevice(FCM_TOKEN);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(relayCalls.some((c) => c.includes('"handle"') && !c.includes('"type"')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.TASKDESK_DATA!, 'push-devices.json'), 'utf8')).length, 0);
});

test('the vector the Android test opens is current', () => {
  const key = Buffer.alloc(32, 0x42);
  const nonce = Buffer.alloc(12, 0x07);
  const payload = { aps: { alert: { title: 'Fix the login', subtitle: 'Recommended: Yes', body: 'Merge the PR?' }, sound: 'default', badge: 1, 'thread-id': 't-123', category: 'td-ask-option' }, taskId: 't-123', askId: 'a-1', answer: 'Yes' };
  const data = fcmData(payload);
  const want = { aad: AAD, key: key.toString('base64'), data, sealed: seal(key, data, nonce) };
  const file = path.join(import.meta.dirname, 'pushseal.fcm.cases.json');
  if (process.env.UPDATE_CASES === '1') fs.writeFileSync(file, `${JSON.stringify(want, null, 1)}\n`);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), want);
});

test('several servers on one phone: through the relay the sid rides inside the blob, the collapse id is per server', async () => {
  const SID = 'phone://example.com:4280';
  await registerPhone({ token: TOKEN, env: 'production', name: 'iPhone', bundle: 'com.example.taskdesk', key: KEY, sid: SID }, 'ann');
  await assert.rejects(registerPhone({ token: TOKEN, env: 'production', bundle: 'com.example.taskdesk', key: KEY, sid: 'x'.repeat(257) }, 'ann'), /Bad sid/);
  apple.length = 0;
  relayCalls.length = 0;
  assert.equal((await notifyTest('ann')).sent, 1);
  const key = Buffer.from(KEY, 'base64');
  assert.deepEqual(open(key, apple[0].body.e!), { aps: { alert: { title: 'Dreamshift', body: 'Notifications work.' }, sound: 'default' }, sid: SID });
  const sent = JSON.parse(relayCalls.find((c) => c.includes('"type"'))!) as { collapse: string };
  assert.equal(sent.collapse, opaqueId(key, groupId(SID, 'test')));
  assert.ok(!relayCalls.join('').includes('example.com'), 'the relay never sees the sid');
  removeDevice(TOKEN);
  await new Promise((r) => setTimeout(r, 50)); // allow: lets the fire-and-forget relay unregister of removeDevice finish before the next test
});

test('badgeSum through the relay: the count only inside the sealed blob, a badge-only push goes as a silent one', async () => {
  const key = randomBytes(32);
  const d = { sid: 'phone://example.com:4280', badgeSum: true as const };
  const a = forDevice(d, { aps: { alert: { title: 'T', body: 'B' }, badge: 2, 'thread-id': 't1' }, taskId: 't1' }, 'alert');
  const alert = relayBody(key, a.payload, 't1', a.type)!;
  assert.equal(alert.type, 'alert');
  assert.equal(alert.badge, undefined, 'no aps.badge at Apple');
  assert.equal((open(key, alert.sealed!) as { badge: number }).badge, 2);
  const b = forDevice(d, { aps: { badge: 3 } }, 'alert');
  const silent = relayBody(key, b.payload, 'b', b.type)!;
  assert.equal(silent.type, 'background');
  assert.deepEqual(open(key, silent.sealed!), { aps: { 'content-available': 1 }, badge: 3, sid: d.sid });
  // Without badgeSum: the badge-only push as before.
  const c = forDevice({ sid: d.sid }, { aps: { badge: 3 } }, 'alert');
  assert.deepEqual(relayBody(key, c.payload, 'b', c.type), { type: 'badge', badge: 3 });
});

// #2929: one task's push goes to several people (owner, a Bot's team, followers); each reads Dreamshift's words in their own app language.
async function botTask(pending: 'reply' | 'ask') {
  const { saveSettings } = await import('./settings.ts');
  const { createTask, updateTask } = await import('./store.ts');
  const { reloadPeople } = await import('./people.ts');
  const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
  fs.writeFileSync(path.join(process.env.TASKDESK_DATA!, 'people.json'), JSON.stringify({ people: [person('ana'), person('ben')] }));
  reloadPeople();
  saveSettings({ language: 'de' }, 'ana');
  saveSettings({ language: 'en' }, 'ben');
  const phones = { ana: 'a1'.repeat(32), ben: 'b1'.repeat(32) };
  for (const [who, token] of Object.entries(phones)) await registerPhone({ token, env: 'production', name: 'iPhone', bundle: 'com.example.taskdesk', key: KEY }, who);
  const t = createTask({ prompt: 'ship it', cwd: os.tmpdir(), model: 'opus' });
  const task = updateTask(t.id, { owner: 'ana', title: '', status: 'input', pending, bot: { team: ['ben'], notify: 'team' } } as never)!;
  apple.length = 0;
  return { task, phones };
}

/** The alert each phone got, by the person it belongs to. */
function alertsOf(phones: Record<string, string>) {
  return Object.fromEntries(Object.entries(phones).map(([who, token]) => {
    const hit = apple.find((a) => a.url.endsWith(token));
    return [who, hit ? (open(Buffer.from(KEY, 'base64'), hit.body.e!) as { aps: { alert: unknown } }).aps.alert : null];
  }));
}

test("a teammate's phone push reads in the teammate's language, the owner's in the owner's (#2929)", async () => {
  // Given: ana (de) owns a Bot task with notify: 'team'; ben (en) is on its team; each has a phone
  const { task, phones } = await botTask('reply');
  // When
  await notifyTask(task);
  // Then
  assert.deepEqual(alertsOf(phones), { ana: { title: 'Dreamshift', body: 'Wartet auf deine Antwort' }, ben: { title: 'Dreamshift', body: 'Waits for your reply' } });
});
