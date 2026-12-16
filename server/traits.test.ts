// The `traits` task action (the model's options: reasoning, Fast mode, Ultracode, service tier), traits on a new task,
// and the person's favorite models (POST /api/settings/favorites).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-traits-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');

const newTask = (model = 'opus') => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model });
  store.updateTask(t.id, { lastMode: 'wait', status: 'input', pending: 'done' });
  return t;
};
const activities = (id: string) => store.getEvents(id).filter((e) => e.kind === 'activity').map((e) => (e as { text: string }).text);

test('traits: sets the whole object, writes an activity row, {} clears', async () => {
  const t = newTask('opus');
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/traits`, { traits: { effort: 'high', fastMode: true } });
  assert.equal(r.status, 200);
  assert.deepEqual((r.body as { traits: unknown }).traits, { effort: 'high', fastMode: true });
  assert.deepEqual(store.getTask(t.id)!.traits, { effort: 'high', fastMode: true });
  assert.deepEqual(activities(t.id), ['Reasoning: High · Fast']);
  // The same again: nothing changes, no second row.
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/traits`, { traits: { fastMode: true, effort: 'high' } });
  assert.equal(activities(t.id).length, 1);
  // The whole object: a pick left out goes back to the default.
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/traits`, { traits: { ultracode: true } });
  assert.deepEqual(store.getTask(t.id)!.traits, { ultracode: true });
  assert.equal(activities(t.id).at(-1), 'Reasoning: Ultracode');
  const cleared = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/traits`, { traits: {} });
  assert.equal((cleared.body as { traits: unknown }).traits, null);
  assert.equal(store.getTask(t.id)!.traits, undefined);
  assert.equal(activities(t.id).at(-1), 'Reasoning: Medium');
});

test('traits: refuses what is not a small plain object', async () => {
  const t = newTask();
  const bad = [undefined, null, 'high', ['high'], { effort: 3 }, { effort: 'x'.repeat(41) }, { effort: null }, Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`k${i}`, true]))];
  for (const traits of bad) assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/traits`, { traits })).status, 400, JSON.stringify(traits));
  assert.equal(store.getTask(t.id)!.traits, undefined);
});

test('a new task takes traits; bad ones are refused', async () => {
  const ok = await callApi(LOCAL_CTX, 'POST', '/api/tasks', { prompt: 'hello', cwd: dir, provider: 'claude', model: 'opus', traits: { effort: 'max' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const id = (ok.body as { id: string }).id;
  assert.deepEqual(store.getTask(id)!.traits, { effort: 'max' });
  const bad = await callApi(LOCAL_CTX, 'POST', '/api/tasks', { prompt: 'hello', cwd: dir, provider: 'claude', model: 'opus', traits: { effort: 1 } });
  assert.equal(bad.status, 400);
});

test('favorites: the whole list, cleaned, at most 50', async () => {
  const r = await callApi(LOCAL_CTX, 'POST', '/api/settings/favorites', { favorites: [{ provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'gpt-6' }, { model: 'x' }, 'no'] });
  assert.equal(r.status, 200);
  const want = [{ provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'gpt-6' }];
  assert.deepEqual((r.body as { favorites: unknown }).favorites, want);
  assert.deepEqual(getSettings().favorites, want);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/favorites', { favorites: 'opus' })).status, 400);
  const many = Array.from({ length: 51 }, (_, i) => ({ provider: 'claude', model: `m${i}` }));
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/favorites', { favorites: many })).status, 400);
  const settings = await callApi(LOCAL_CTX, 'GET', '/api/settings');
  assert.deepEqual((settings.body as { favorites: unknown }).favorites, want);
  await callApi(LOCAL_CTX, 'POST', '/api/settings/favorites', { favorites: [] });
  assert.deepEqual(getSettings().favorites, []);
});

test("route-mode: Automatic's mode for one task; refused on a task without Automatic or with a bad mode", async () => {
  const plain = newTask();
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${plain.id}/route-mode`, { mode: 'quality' })).status, 400);
  const t = newTask();
  store.updateTask(t.id, { route: { pick: 'opus', reason: 'x' } });
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/route-mode`, { mode: 'turbo' })).status, 400);
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/route-mode`, { mode: 'economy' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(store.getTask(t.id)!.route, { pick: 'opus', reason: 'x', mode: 'economy' });
  assert.equal(activities(t.id).at(-1), 'Automatic: Economy');
  // The person's own setting stays as it was.
  assert.equal(getSettings().routeMode, 'balanced');
  // Switching mode clamps an existing routed effort into the new mode's allowed window.
  store.updateTask(t.id, { route: { pick: 'opus', effort: 'high', reason: 'x', mode: 'balanced' } });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/route-mode`, { mode: 'economy' });
  assert.equal(store.getTask(t.id)!.route?.effort, 'medium', 'Economy clamps high → medium');
  store.updateTask(t.id, { route: { pick: 'opus', effort: 'low', reason: 'x', mode: 'economy' } });
  await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/route-mode`, { mode: 'quality' });
  assert.equal(store.getTask(t.id)!.route?.effort, 'medium', 'Quality clamps low → medium');
});
