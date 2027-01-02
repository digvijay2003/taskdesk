import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-repair-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
const store = await import('./store.ts');

test('a queued repair does not resume a job the person paused by hand, also after an automatic pause', async () => {
  const { countFailure, startRepairs } = await import('./runner.ts');
  const { loadCare } = await import('./care.ts');
  const { FAIL_PAUSE } = await import('./schedgate.ts');
  const { callApi } = await import('./tools.ts');
  const { LOCAL_CTX } = await import('./ctx.ts');
  for (const failures of [1, FAIL_PAUSE]) {
    const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
    const job = { id: 'watch', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() + 3_600_000 };
    store.updateTask(t.id, { pending: null, busy: false, workflow: { jobs: [job] } });
    for (let i = 0; i < failures; i++) countFailure(t.id, job.id, 'Failed: unavailable');
    const state = () => loadCare(null).failures.find((f) => f.task === t.id && f.repair)?.repair?.state;
    assert.equal(state(), 'queued');
    assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/tasks/' + t.id + '/pause-job', { jobId: job.id })).status, 200);
    const sent: string[] = [];
    startRepairs(Date.now(), async (id) => { sent.push(id); });
    assert.deepEqual(sent, []);
    assert.equal(state(), 'dropped');
    store.deleteTask(t.id);
  }
});

test('no repair brings back a job whose end has come: not a queued one, not one in progress', async () => {
  const { countFailure, tick } = await import('./runner.ts');
  const { loadCare, saveCare } = await import('./care.ts');
  const { FAIL_PAUSE } = await import('./schedgate.ts');
  const { callApi } = await import('./tools.ts');
  const { LOCAL_CTX } = await import('./ctx.ts');
  for (const failures of [1, FAIL_PAUSE]) {
    saveCare(null, { failures: [], repairs: {} });
    const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
    try {
      const job = { id: 'watch', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() + 3_600_000, endsAt: Date.now() - 1000 };
      store.updateTask(t.id, { pending: null, busy: false, workflow: { jobs: [job] } });
      for (let i = 0; i < failures; i++) countFailure(t.id, job.id, 'Failed: unavailable');
      tick();
      const now = () => store.getTask(t.id)!.workflow!.jobs[0];
      assert.ok(now().paused && !now().failures);
      assert.equal(loadCare(null).failures.find((f) => f.task === t.id && f.repair)?.repair?.state, 'dropped');
      const resume = (ctx: typeof LOCAL_CTX) => callApi(ctx, 'POST', `/api/tasks/${t.id}/resume-job`, { jobId: job.id });
      assert.equal((await resume({ ...LOCAL_CTX, via: t.id })).status, 409);
      assert.ok(now().paused);
      assert.equal((await resume(LOCAL_CTX)).status, 200, 'the person can');
    } finally {
      store.deleteTask(t.id); // before a repair's turn starts
    }
  }
});

test('a queued repair does not start after the person ended the schedule or the Bot', async () => {
  const { countFailure, startRepairs } = await import('./runner.ts');
  const { loadCare, saveCare } = await import('./care.ts');
  const { callApi } = await import('./tools.ts');
  const { LOCAL_CTX } = await import('./ctx.ts');
  const ways: Record<string, (id: string) => Promise<unknown>> = {
    'the schedule was ended': (id) => callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/unschedule`, {}),
    'the schedule was ended with the chat': (id) => callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/archive`, { endJobs: true }),
    '': async () => {},
  };
  for (const [why, end] of Object.entries(ways)) {
    saveCare(null, { failures: [], repairs: {} });
    const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
    store.updateTask(t.id, { pending: null, busy: false, workflow: { jobs: [{ id: 'watch', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() + 3_600_000 }] } });
    countFailure(t.id, 'watch', 'Failed: unavailable');
    await end(t.id);
    const sent: string[] = [];
    startRepairs(Date.now(), async (id) => { sent.push(id); });
    const repair = loadCare(null).failures.find((f) => f.task === t.id && f.repair)?.repair;
    assert.deepEqual([sent.length, repair?.state], why ? [0, 'dropped'] : [1, 'started'], why || 'nothing ended: the repair starts');
    if (why) assert.ok(why.startsWith(repair!.why!), repair!.why);
    store.deleteTask(t.id);
  }
});

test('a job due while a repair starts waits for the repair', async () => {
  const { countFailure, tick } = await import('./runner.ts');
  const { saveCare } = await import('./care.ts');
  saveCare(null, { failures: [], repairs: {} });
  const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
  try {
    const due = Date.now() - 1000;
    const job = { cron: '0 * * * *', prompt: 'check' };
    store.updateTask(t.id, { pending: null, busy: false, workflow: { jobs: [{ ...job, id: 'failed', nextRunAt: Date.now() + 3_600_000 }, { ...job, id: 'due', nextRunAt: due }] } });
    countFailure(t.id, 'failed', 'Failed: unavailable');
    tick();
    assert.ok(store.getEvents(t.id).some((e) => e.kind === 'activity' && e.text.startsWith('Care: repairing')), 'the repair started');
    assert.equal(store.getTask(t.id)!.workflow!.jobs[1].nextRunAt, due, 'the other job still waits');
  } finally {
    store.deleteTask(t.id); // before the repair's turn starts
  }
});

test('a queued repair waits while the Bot is at its AI usage limit', async () => {
  const { countFailure, startRepairs } = await import('./runner.ts');
  const { loadCare, saveCare } = await import('./care.ts');
  const { botFrom } = await import('./bots.ts');
  saveCare(null, { failures: [], repairs: {} });
  const t = store.createTask({ prompt: 'watch', cwd: dir, model: 'sonnet' });
  const limit = (usd: number) => {
    const bot = botFrom({ name: 'Limited', job: 'j', aiLimit: { mode: 'spend', usd } }, null, t.id);
    if ('error' in bot) throw new Error(bot.error);
    store.updateTask(t.id, { bot });
  };
  store.updateTask(t.id, { pending: null, busy: false, workflow: { jobs: [{ id: 'watch', cron: '0 * * * *', prompt: 'check', nextRunAt: Date.now() + 3_600_000 }] } });
  // It already spent $10 this month on a pay-per-use key.
  const now = Date.now();
  const usage = path.join(dir, 'data', 'usage');
  fs.mkdirSync(usage, { recursive: true });
  fs.appendFileSync(path.join(usage, `${new Date(now).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ t: now, task: t.id, k: 'workflow', m: 'claude-opus-4-1', metered: true, i: 2_000_000, o: 0, cr: 0, cw: 0 }) + '\n');
  countFailure(t.id, 'watch', 'Failed: unavailable');
  const sent: string[] = [];
  const repair = () => {
    startRepairs(Date.now(), async (id) => { sent.push(id); });
    return [sent.length, loadCare(null).failures.find((f) => f.task === t.id)?.repair?.state];
  };
  limit(5);
  assert.deepEqual(repair(), [0, 'queued'], 'it waits at the limit');
  limit(50);
  assert.deepEqual(repair(), [1, 'started'], 'it starts once the limit is raised');
  store.deleteTask(t.id);
});
