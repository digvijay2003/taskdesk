// Snippets of the Inbox (routes/snippets.ts, docs/inbox.md "Snippets"): per person, made, changed and deleted by the
// person or their own agents (through the `api` tool); checked like web/snippets.ts says. Also: New mail's recipient
// suggestions leave out automatic senders (the sync's rule, kit isAutoAddress).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-snippets-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.XDG_CACHE_HOME = path.join(dir, 'cache');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const api = async (method: 'GET' | 'POST' | 'DELETE', p: string, body?: Record<string, unknown>, ctx: typeof LOCAL_CTX = LOCAL_CTX) => (await callApi(ctx, method, p, body)) as { status: number; body: any };
const agent = { ...LOCAL_CTX, via: 'agent-task' };

test('snippets: make, list A-Z, change, refuse bad ones, delete and bring back; agents may too', async () => {
  assert.deepEqual((await api('GET', '/api/snippets')).body.snippets, []);
  const a = await api('POST', '/api/snippets', { name: 'Thanks', body: 'Thank you, {first_name}!\n{my_name}' });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.before, null);
  const id = a.body.snippet.id as string;
  // The person's own agent may make and change snippets too (only sending is the person's).
  const b = await api('POST', '/api/snippets', { name: 'Intro', body: 'Meet {name}', subject: 'Intro: {company}', to: 'ana@example.com', bcc: 'crm@example.com' }, agent);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const list = (await api('GET', '/api/snippets', undefined, agent)).body;
  assert.deepEqual(list.snippets.map((s: any) => s.name), ['Intro', 'Thanks']);
  assert.equal(typeof list.myName, 'string');

  const c = await api('POST', '/api/snippets', { id, name: 'Thanks!', body: 'Thanks' });
  assert.equal(c.body.before.name, 'Thanks');
  assert.equal(c.body.snippet.id, id);

  assert.equal((await api('POST', '/api/snippets', { name: 'intro', body: 'x' })).status, 409, 'names are unique (any case)');
  assert.equal((await api('POST', '/api/snippets', { name: '', body: 'x' })).status, 400);
  assert.equal((await api('POST', '/api/snippets', { name: 'Long', body: 'x'.repeat(20_001) })).status, 400);
  assert.equal((await api('POST', '/api/snippets', { id: '../x', name: 'Bad', body: 'x' })).status, 400);

  const d = await api('DELETE', `/api/snippets/${id}`);
  assert.equal(d.body.snippet.name, 'Thanks!');
  assert.equal((await api('DELETE', `/api/snippets/${id}`)).status, 404);
  // Undo of a delete: the same snippet again, with its id.
  assert.equal((await api('POST', '/api/snippets', d.body.snippet)).body.snippet.id, id);
  assert.equal((await api('GET', '/api/snippets')).body.snippets.length, 2);
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'snippets.json'), 'utf8'));
  assert.equal(file.snippets.length, 2);
  assert.equal(fs.statSync(path.join(dir, 'data', 'snippets.json')).mode & 0o777, 0o600);
});

test('New mail suggests no automatic senders (noreply, notifications@, GitHub)', async () => {
  await api('POST', '/api/inbox/auto', { on: false });
  const src = (await api('POST', '/api/inbox/sources', { channel: 'email', account: 'me@example.com' })).body.source;
  await api('POST', '/api/inbox/threads', {
    source: src.id,
    ext: 'x1',
    subject: 'PR',
    state: 'fyi',
    messages: [
      { id: 'a', from: 'GitHub', addr: 'notifications@github.com', at: 1, text: 'review', to: 'me@example.com' },
      { id: 'b', from: 'Shop', addr: 'no-reply@shop.example.com', at: 2, text: 'receipt', to: 'me@example.com' },
      { id: 'c', from: 'Me', fromMe: true, at: 3, text: 'ok', to: 'reply+ABC@reply.github.com, Ana <ana@example.com>' },
    ],
  });
  const c = (await api('GET', '/api/inbox/contacts')).body.contacts as { email: string }[];
  assert.deepEqual(c.map((x) => x.email), ['ana@example.com']);
});
