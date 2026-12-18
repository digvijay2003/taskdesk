// A held reply on a channel not sent in code (Telegram here): a newer draft written while it waited stays ready, while
// the agent sends the held text and its /sent report records that text without clearing the newer draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-held-draft-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_KIT_SECRETS = 'file';
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const inbox = await import('./inbox.ts');
const out = await import('./inboxsend.ts');
const routes = await import('./routes/inbox.ts');
const store = await import('./store.ts');
const runner = await import('./runner.ts');
const pick = (t: { draft?: { text: string; state?: string }; pendingSend?: { text: string } }) => ({ draft: t.draft?.text, state: t.draft?.state, pending: t.pendingSend?.text });

test('a held non-code send keeps a newer draft ready and reports the held text', async () => {
  const src = inbox.addSource(null, { channel: 'telegram', account: '@held' }).source;
  const t = inbox.upsertThread(null, { source: src.id, ext: 'p1', people: ['Ann'], messages: [{ id: 'm1', from: 'Ann', at: 1000, text: 'Hi' }], draft: { text: 'Held text' } });
  const task = store.createTask({ prompt: 'x', cwd: dir, model: 'm', channel: 'inbox', title: 'Ann' });
  inbox.linkThreadTask(null, t.id, task.id);
  try {
    const { item } = await out.createSend(null, { key: 'held-draft-small', kind: 'reply', thread: t.id, body: { text: 'Held text' }, sendAt: Date.now() + 60_000 });
    inbox.updateThread(null, t.id, { draft: 'Newer draft' }, 'person');

    assert.equal((await routes.sendHeld(null, item)).ok, true);
    assert.deepEqual(pick(inbox.findThread(null, t.id)!), { draft: 'Newer draft', state: 'ready', pending: 'Held text' });
    await until('the session was told to send the held text', () => store.getEvents(task.id).some((e) => e.kind === 'user' && e.text.includes('\nHeld text\n') && !e.text.includes('Newer draft')));

    inbox.markSent(null, t.id, { messageId: 'm-held' });
    const thread = inbox.findThread(null, t.id)!;
    assert.deepEqual(pick(thread), { draft: 'Newer draft', state: 'ready', pending: undefined });
    assert.deepEqual([thread.messages.at(-1)?.text, thread.messages.at(-1)?.fromMe], ['Held text', true]);
  } finally {
    runner.stop(task.id);
  }
});
