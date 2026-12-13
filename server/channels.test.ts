// The chat core (channels.ts) with a fake messenger: which of the chat task's events go out, once, and how a button
// press of an old card is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ch-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const ch = await import('./channels.ts');

// A messenger with buttons that records what it sends.
const sent: { parts: string[]; choices?: { label: string }[]; card?: string }[] = [];
ch.registerChannel({
  id: 'email',
  label: 'Fake',
  available: () => true,
  live: () => true,
  linked: () => true,
  format: (md) => md,
  maxLen: 4000,
  buttons: true,
  async send(_p, msg) {
    sent.push(msg);
  },
});
ch.startChannels();

const task = store.createTask({ prompt: 'hi', cwd: dir, model: 'x', channel: 'whatsapp', title: 'Personal Assistant' });
fs.mkdirSync(path.join(data, 'assistant'), { recursive: true });
fs.writeFileSync(path.join(data, 'assistant', 'local.json'), JSON.stringify({ taskId: task.id, via: 'email' }));
const settle = () => new Promise((r) => setTimeout(r, 30));

test('a question card goes out when it opens (ask_user opens it with an update), once, and not when answered', async () => {
  sent.length = 0;
  const ask = store.addEvent(task.id, { kind: 'ask', question: 'Apples or pears?', options: [{ label: 'Apples' }, { label: 'Pears' }], deciding: true } as never);
  await settle();
  assert.equal(sent.length, 0, 'still deciding: the orchestrator may answer it');
  store.patchEvent(task.id, ask.id, { deciding: false });
  await settle();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].choices, [{ label: 'Apples' }, { label: 'Pears' }]);
  assert.equal(sent[0].card, ask.id, 'the buttons carry the card');
  store.patchEvent(task.id, ask.id, { deciding: false });
  store.patchEvent(task.id, ask.id, { answered: 'Pears' });
  await settle();
  assert.equal(sent.length, 1, 'neither again nor once answered');
});

test('a card answered or replaced takes no pick from its old button', async () => {
  const open = store.addEvent(task.id, { kind: 'ask', question: 'Now?', options: [{ label: 'Yes' }] } as never);
  assert.equal(ch.cardOpen(null, open.id), true);
  store.patchEvent(task.id, open.id, { answered: 'Yes' });
  assert.equal(ch.cardOpen(null, open.id), false);
  assert.equal(ch.cardOpen(null, 'no-such-card'), false);
});

test('the agent text goes out; the person typing in the app is mirrored; nothing for another task', async () => {
  sent.length = 0;
  store.addEvent(task.id, { kind: 'assistant', text: 'Done **now**.' } as never);
  store.addEvent(task.id, { kind: 'user', text: 'from the app', by: 'person' } as never);
  const other = store.createTask({ prompt: 'x', cwd: dir, model: 'x' });
  store.addEvent(other.id, { kind: 'assistant', text: 'not for the chat' } as never);
  await settle();
  assert.deepEqual(
    sent.map((m) => m.parts.join('')),
    ['Done **now**.', '💻 In Taskdesk: from the app'],
  );
});

test('a short line right after an open question does not go out; a real text does', async () => {
  sent.length = 0;
  const ask = store.addEvent(task.id, { kind: 'ask', question: 'Dinner?', options: [{ label: 'Pasta' }] } as never);
  store.addEvent(task.id, { kind: 'orchestrator', action: 'escalate', text: '' } as never);
  store.addEvent(task.id, { kind: 'assistant', text: 'Waiting for your pick.' } as never);
  await settle();
  assert.equal(sent.length, 1);
  assert.ok(sent[0].parts[0].startsWith('❓ **Dinner?**'));
  store.patchEvent(task.id, ask.id, { answered: 'Pasta' });
  store.addEvent(task.id, { kind: 'assistant', text: 'Pasta it is.' } as never);
  await settle();
  assert.equal(sent.at(-1)!.parts[0], 'Pasta it is.');
});

test('cardAsk: callouts read as signs, fields as lines to fill in', () => {
  const text = ch.cardAsk({ id: 'a', at: 1, kind: 'ask', question: 'Delete them?', context: '> [!WARNING]\n> This cannot be undone.', options: [], links: [], commands: [], fields: [{ label: 'VAT ID', placeholder: 'DE123456789' }, { label: 'Code', kind: 'code' }] } as never);
  assert.match(text, /> ⚠️\n> This cannot be undone\./);
  assert.match(text, /VAT ID: \(e\.g\. DE123456789\)\nCode: …/);
});

test('messengerLink: share links become the app deep link, server and tailnet pages are left out, public links stay', async () => {
  const { messengerLink } = await import('./channels.ts');
  const hosts = ['box.tailxxxx.ts.net', 'taskdesk.mesh.internal'];
  assert.equal(messengerLink('taskdesk://netshare/0123456789abcdef', hosts), 'taskdesk://netshare/0123456789abcdef');
  assert.equal(messengerLink('https://box.tailxxxx.ts.net/s/0123456789abcdef/', hosts), 'taskdesk://netshare/0123456789abcdef');
  assert.equal(messengerLink('http://0123456789abcdef.share.localhost:23456/', hosts), 'taskdesk://netshare/0123456789abcdef');
  assert.equal(messengerLink('https://box.tailxxxx.ts.net:5173/', hosts), null);
  assert.equal(messengerLink('https://other.tailxxxx.ts.net/', hosts), null);
  assert.equal(messengerLink('http://taskdesk.mesh.internal/', hosts), null);
  assert.equal(messengerLink('/preview/abc/index.html', hosts), null);
  assert.equal(messengerLink('http://localhost:5173/', hosts), null);
  assert.equal(messengerLink('https://github.com/example/repo/pull/1', hosts), 'https://github.com/example/repo/pull/1');
});

test('a card link the phone cannot open from a messenger says where to open it', async () => {
  const { cardDone } = await import('./channels.ts');
  const text = cardDone({ summary: 'Done', links: [{ label: 'Preview', url: 'https://box.tailxxxx.ts.net:5173/' }, { label: 'PR', url: 'https://github.com/example/repo/pull/1' }] } as never);
  assert.match(text, /🔗 Preview \(open it in the Taskdesk app\)/);
  assert.match(text, /🔗 PR: https:\/\/github.com\/example\/repo\/pull\/1/);
});
