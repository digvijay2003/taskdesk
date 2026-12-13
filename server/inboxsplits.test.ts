// Split inbox on the service (routes/inbox.ts POST /api/inbox/splits, server/inbox.ts setSplits): the person's own
// tabs, kept next to the sorting rules; only the person's click changes them (agents get 403); a bad list is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-inboxsplits-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_KIT_HOME = path.join(dir, 'kit');
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_INBOX_SYNC = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { readInbox, resetInboxCache } = await import('./inbox.ts');
const api = async (method: 'GET' | 'POST', p: string, body?: Record<string, unknown>, ctx = LOCAL_CTX) => (await callApi(ctx, method, p, body)) as { status: number; body: any };

test('splits: none at first, the person saves them (kept on disk), agents get 403, a bad list 400, null back to the defaults', async () => {
  let r = await api('GET', '/api/inbox');
  assert.equal(r.body.splits, null);
  const mine = [
    { id: 'important', kind: 'important', name: 'Top' },
    { id: 'q-1', kind: 'query', value: 'from:github.com', name: 'GitHub' },
  ];
  const agent = { ...LOCAL_CTX, via: 'agent-task' };
  r = await api('POST', '/api/inbox/splits', { splits: mine }, agent);
  assert.equal(r.status, 403);
  assert.equal(readInbox(null).splits, undefined);
  r = await api('POST', '/api/inbox/splits', { splits: mine });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.splits.map((s: { id: string }) => s.id), ['important', 'q-1', 'other']);
  resetInboxCache();
  assert.deepEqual(readInbox(null).splits?.map((s) => s.id), ['important', 'q-1', 'other'], 'kept in the inbox file');
  r = await api('GET', '/api/inbox');
  assert.equal(r.body.splits[1].value, 'from:github.com');
  r = await api('POST', '/api/inbox/splits', { splits: [{ id: 'x', kind: 'query', value: 'after:2026/01/01' }] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /search/);
  assert.equal(readInbox(null).splits?.length, 3, 'a refused list changes nothing');
  r = await api('POST', '/api/inbox/splits', { splits: null });
  assert.equal(r.status, 200);
  assert.equal(r.body.splits, null);
  assert.equal(readInbox(null).splits, undefined);
});
