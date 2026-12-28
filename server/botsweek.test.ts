// GET /api/bots "AI cost this week" counts the whole week where the Bot's owner is, also when the owner is west of the
// server: on a Sunday evening in Los Angeles a UTC server is already in its Monday (routes/bots.ts botsFor).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TZ = 'UTC';
const NOW = Date.parse('2026-12-14T04:00:00Z'); // Monday 04:00 on the server, Sunday 20:00 in Los Angeles
Date.now = () => NOW;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-botsweek-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_PRICES = 'off';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { costOf } = await import('./usagelog.ts');

test('a Bot’s week cost covers the owner’s whole week when the server is already in its Monday', async () => {
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/time-zone', { timeZone: 'America/Los_Angeles' })).status, 200);
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/bot`, { name: 'Ops', face: '🤖', job: 'Ops.', level: 1, budget: 10 })).status, 200);
  // One model call each day of the owner's week, Monday 7 to Sunday 13 December at 12:00 in Los Angeles; and one on
  // the Sunday before (6 December), which is last week there.
  const usage = path.join(process.env.TASKDESK_DATA!, 'usage');
  fs.mkdirSync(usage, { recursive: true });
  let one = 0;
  for (let d = 6; d <= 13; d++) {
    const at = Date.parse(`2026-12-${String(d).padStart(2, '0')}T20:00:00Z`);
    const row = { t: at, task: t.id, k: 'task', m: 'claude-opus-4-1', i: 0, o: 100_000, cr: 0, cw: 0 };
    one = costOf(row as never);
    fs.appendFileSync(path.join(usage, `${new Date(at).toISOString().slice(0, 10)}.jsonl`), JSON.stringify(row) + '\n');
  }
  assert.ok(one > 0);
  const requests = [1, 2].map(() => callApi(LOCAL_CTX, 'GET', '/api/bots'));
  const [r, concurrent] = await Promise.all(requests);
  assert.equal(r.status, 200);
  assert.deepEqual(concurrent.body, r.body);
  const bot = (r.body as { id: string; aiCost: number }[]).find((x) => x.id === t.id)!;
  // Before, only the server's Saturday and Sunday were read: 2 of the 7 days.
  assert.equal(bot.aiCost.toFixed(2), (7 * one).toFixed(2));
});

test('cold Bot shipped counts scan events asynchronously without loading the full event list into memory', async () => {
  const t = store.createTask({ prompt: 'ship', cwd: dir, model: 'opus' });
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/bot`, { name: 'Shipper', face: '🤖', job: 'Ship.', level: 1, budget: 10 })).status, 200);
  const evFile = path.join(process.env.TASKDESK_DATA!, 'events', `${t.id}.jsonl`);
  const recent = NOW - 3600_000;
  const old = NOW - 10 * 86_400_000;
  // Write directly to disk and evict from memory so GET /api/bots exercises the cold async scan path.
  const rows = [
    { id: 'u1', kind: 'user', by: 'person', text: 'go', at: recent },
    { id: 't1', kind: 'tool', name: 'Bash', summary: 'https://github.com/org/repo/pull/999', at: recent },
    { id: 'a-old', kind: 'assistant', text: 'Shipped https://github.com/org/repo/pull/1', at: old },
    { id: 'a1', kind: 'assistant', text: 'Starting...', at: recent },
    { patch: 'a1', fields: { text: 'Shipped https://github.com/org/repo/pull/10' } },
    { id: 'a-hidden', kind: 'assistant', text: 'Shipped https://github.com/org/repo/pull/11', at: recent },
    { patch: 'a-hidden', fields: { hidden: true } },
    { id: 'd1', kind: 'done', summary: 'Done', links: [{ label: 'PR', url: 'https://github.com/org/repo/pull/12' }], at: recent },
    { id: 'd2', kind: 'done', summary: 'Duplicate https://github.com/org/repo/pull/10', links: [], at: recent },
  ];
  fs.writeFileSync(evFile, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  store.trimEventsTo(0);
  assert.equal(store.eventsLoaded(t.id), false);

  const r = await callApi(LOCAL_CTX, 'GET', '/api/bots');
  assert.equal(r.status, 200);
  const bot = (r.body as { id: string; shipped: number }[]).find((x) => x.id === t.id)!;
  assert.equal(bot.shipped, 2, 'counts patched assistant PR #10 and done link PR #12, ignoring old, tool, hidden, and duplicates');
  assert.equal(store.eventsLoaded(t.id), false, 'cold shipped count must not pull bulky Bot histories into the LRU cache');
});
