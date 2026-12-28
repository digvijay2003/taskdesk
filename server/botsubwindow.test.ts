// A Bot's "% of subscription" share is counted over the provider's own usage window, not from Monday: the person's own
// use before Monday, in the same Claude week, is not the Bot's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TZ = 'UTC';
const NOW = Date.parse('2026-12-14T09:00:00Z'); // Monday 09:00
Date.now = () => NOW;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-botsubwindow-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
fs.mkdirSync(path.join(data, 'usage'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const bots = await import('./bots.ts');
const { botAiLimitReached } = await import('./runner.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const H = 3_600_000;
const row = (t: number, task: string, i: number) =>
  fs.appendFileSync(path.join(data, 'usage', `${new Date(t).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ t, task, k: 'task', m: 'claude-opus-4-1', i, o: 0, cr: 0, cw: 0 }) + '\n');

test('a Bot that used a sliver of the Claude week is not paused by the person’s own use before Monday', async () => {
  const monday = bots.weekStart(NOW, 'UTC');
  const windowStart = monday - 2 * 24 * H + 10 * H; // Claude's week: Saturday 10:00 to the next Saturday
  fs.writeFileSync(path.join(data, 'usage.json'), JSON.stringify({ 'ann@example.com': { fiveHour: null, sevenDay: { pct: 60, resetsAt: windowStart + 7 * 24 * H }, at: NOW } }));
  const own = store.createTask({ prompt: 'own work', cwd: dir, model: 'opus' });
  const t = store.createTask({ prompt: 'p', cwd: dir, model: 'opus' });
  const b = bots.botFrom({ name: 'Limited', job: 'j', aiLimit: { mode: 'subscription', pct: 50 } }, null, t.id);
  if ('error' in b) throw new Error(b.error);
  store.updateTask(t.id, { bot: b });
  row(windowStart + 4 * H, own.id, 20_000_000); // the person, Saturday afternoon
  row(monday + 1 * H, t.id, 100_000); // the Bot, Monday morning
  assert.equal(botAiLimitReached(store.getTask(t.id)!, NOW), false);
  const list = (await callApi(LOCAL_CTX, 'GET', '/api/bots')).body as { id: string; aiSubPct: number }[];
  assert.equal(list.find((x) => x.id === t.id)?.aiSubPct, 0.3);
});
