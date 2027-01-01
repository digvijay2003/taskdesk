// Archive or Send in the Inbox while a newer mail of the conversation is not read in yet: that mail stays in the Gmail
// inbox, unread, and the next sync opens the conversation again (server/inboxsync.ts mirrorInCode, kit mirrorAction).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-archive-unseen-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.XDG_CACHE_HOME = path.join(dir, 'cache');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
fs.mkdirSync(path.join(dir, 'kit', 'google'), { recursive: true });
fs.writeFileSync(path.join(dir, 'kit', 'connectors.json'), JSON.stringify({ connectors: { 'google-demo': { recipe: 'google', type: 'stdio', email: 'me@example.com', env: { USER_GOOGLE_EMAIL: 'me@example.com', WORKSPACE_MCP_CREDENTIALS_DIR: '${TASKDESK_KIT_HOME}/google' } } } }));
fs.writeFileSync(path.join(dir, 'kit', 'google', 'me@example.com.json'), JSON.stringify({ token: 'ya29.fake', expiry: '2999-01-01T00:00:00Z', refresh_token: 'r', client_id: 'c', token_uri: 'https://oauth2.googleapis.com/token' }));

// A Gmail with labels per message and a history, like the real one.
const mails: { id: string; threadId: string; text: string; at: number; labels: Set<string> }[] = [];
const receive = (threadId: string, text: string, labels = ['INBOX', 'UNREAD']) => mails.push({ id: `m${mails.length + 1}`, threadId, text, at: Date.now(), labels: new Set(labels) });
const labelsOf = (text: string) => [...mails.find((m) => m.text === text)!.labels].sort();
const real = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(input instanceof Request ? input.url : input));
  if (u.hostname !== 'gmail.googleapis.com') return real(input, init);
  const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
  const change = (of: (m: (typeof mails)[number]) => boolean) => {
    const b = JSON.parse(String(init?.body));
    for (const m of mails.filter(of)) {
      for (const l of b.removeLabelIds ?? []) m.labels.delete(l);
      for (const l of b.addLabelIds ?? []) m.labels.add(l);
    }
  };
  const p = u.pathname.replace('/gmail/v1/users/me', '');
  if (p === '/profile') return ok({ emailAddress: 'me@example.com', historyId: String(mails.length + 1) });
  if (p === '/history') {
    const from = Number(u.searchParams.get('startHistoryId'));
    return ok({ history: mails.filter((m, i) => i + 1 >= from && m.labels.has(u.searchParams.get('labelId')!)).map((m) => ({ messagesAdded: [{ message: { id: m.id, threadId: m.threadId } }] })) });
  }
  if (p === '/threads') return ok({ threads: [...new Set(mails.filter((m) => m.labels.has('INBOX') && (!u.searchParams.get('q')!.includes('is:unread') || m.labels.has('UNREAD'))).map((m) => m.threadId))].map((id) => ({ id })) });
  if (p === '/messages/batchModify') {
    const { ids } = JSON.parse(String(init?.body));
    change((m) => ids.includes(m.id));
    return new Response(null, { status: 204 });
  }
  if (p === '/messages/send') {
    receive(JSON.parse(String(init?.body)).threadId, 'My reply', ['SENT']);
    return ok({ id: mails.at(-1)!.id });
  }
  const [, id, modify] = p.match(/^\/threads\/([^/]+)(\/modify)?$/) ?? [];
  if (modify) return change((m) => m.threadId === id), ok({ id });
  return ok({ id, messages: mails.filter((m) => m.threadId === id).map((m) => ({ id: m.id, threadId: id, labelIds: [...m.labels], internalDate: String(m.at), payload: { mimeType: 'text/plain', headers: [{ name: 'From', value: m.labels.has('SENT') ? 'me@example.com' : 'Ann <ann@example.com>' }, { name: 'To', value: 'me@example.com' }, { name: 'Subject', value: 'News' }], body: { data: Buffer.from(m.text).toString('base64url') } } })) });
}) as typeof fetch;

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const inbox = await import('./inbox.ts');
const { syncPerson } = await import('./inboxsync.ts');
const post = async (p: string, body: Record<string, unknown>) => (await callApi(LOCAL_CTX, 'POST', p, body)) as { status: number; body: any };

test('Archive leaves a mail the Inbox has not read yet in the Gmail inbox, and the next sync shows it', async () => {
  await post('/api/inbox/auto', { on: false });
  await post('/api/inbox/sources', { channel: 'email', account: 'me@example.com', connector: 'google-demo' });
  receive('t1', 'All good');
  const thread = () => inbox.readInbox(null).threads.find((t) => t.ext === 't1')!;
  await until('the first mail is read in', async () => (await syncPerson(null), thread()));

  receive('t1', 'The server is on fire');
  await post(`/api/inbox/threads/${thread().id}`, { state: 'done', unread: false });
  await until('the mail the person saw is archived and read in Gmail', () => !labelsOf('All good').length);
  assert.deepEqual(labelsOf('The server is on fire'), ['INBOX', 'UNREAD'], 'the newer one is neither');

  await syncPerson(null);
  assert.deepEqual([thread().state, thread().unread, thread().messages.at(-1)!.text], ['needs', true, 'The server is on fire']);
  // Now the person has it: Archive takes the whole conversation out of the Gmail inbox.
  await post(`/api/inbox/threads/${thread().id}`, { state: 'done', unread: false });
  await until('archived with the rest', () => !labelsOf('The server is on fire').length);
});

test('Send too: the reply does not answer a mail the Inbox had not read in yet', async () => {
  receive('t2', 'Is 5000 fine?');
  await syncPerson(null);
  const thread = () => inbox.readInbox(null).threads.find((t) => t.ext === 't2')!;
  receive('t2', 'I meant 50000');
  assert.equal((await post(`/api/inbox/threads/${thread().id}/send`, { text: 'My reply' })).body.state, 'done');
  assert.deepEqual(labelsOf('I meant 50000'), ['INBOX', 'UNREAD']);
  await syncPerson(null);
  assert.deepEqual([thread().state, thread().unread, thread().messages.map((m) => m.text)], ['needs', true, ['Is 5000 fine?', 'I meant 50000', 'My reply']]);
  assert.deepEqual(labelsOf('I meant 50000'), ['INBOX', 'UNREAD'], 'still there after the sync');
});
