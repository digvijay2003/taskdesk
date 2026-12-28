// Decision-stack picks/undo/close and card questions are the person's own clicks: agents get 403.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-stackguards-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const sf = await import('./stackflow.ts');
const { callApi } = await import('./tools.ts');

test('agents cannot pick, undo, close or ask on stack cards; the person still can', async () => {
  const cwd = path.join(dir, 'work');
  fs.mkdirSync(cwd, { recursive: true });
  const task = store.createTask({ prompt: 'Review PRs', cwd, model: 'opus', title: 'Review' });
  const made = sf.changeStack(task.id, {
    title: 'My stack',
    add: [{ id: 'c1', question: 'Merge PR #1?', options: [{ label: 'Merge' }, { label: 'Decline' }] }],
  });
  assert.equal(made.error, undefined, made.text);
  const stack = sf.currentStack(task.id)!;
  const agent = { person: null as string | null, actor: { kind: 'system' as const }, via: task.id };
  for (const [action, body] of [
    ['stack-pick', { stack: stack.id, card: 'c1', option: 0, rev: 1 }],
    ['stack-undo', { stack: stack.id, card: 'c1' }],
    ['stack-close', { stack: stack.id }],
    ['stack-ask', { stack: stack.id, card: 'c1', text: 'Why merge?' }],
    ['explain', { cardId: 'c1', index: 0, text: 'Why?' }],
  ] as [string, Record<string, unknown>][]) {
    assert.equal((await callApi(agent, 'POST', `/api/tasks/${task.id}/${action}`, body)).status, 403, action);
  }
  const person = { person: null as string | null, actor: { kind: 'system' as const } };
  assert.equal((await callApi(person, 'POST', `/api/tasks/${task.id}/stack-ask`, { stack: stack.id, card: 'nope', text: 'Why?' })).status, 400);
});

test('a duplicate stack-ask still unarchives, clears a reminder and returns the stack, without a second question', async () => {
  const { askOnCard } = await import('./cardqaflow.ts');
  const task = store.createTask({ prompt: 'Review PRs', cwd: dir, model: 'opus', title: 'Review' });
  sf.changeStack(task.id, { title: 'My stack', add: [{ id: 'c1', question: 'Merge PR #1?', options: [{ label: 'Merge' }] }] });
  const stack = sf.currentStack(task.id)!;
  askOnCard(task.id, { stack: stack.id, card: 'c1' }, 'Why merge?', 'You');
  store.updateTask(task.id, { status: 'archived', archivedAt: Date.now(), remindAt: Date.now() + 60_000 });
  const r = await callApi({ person: null, actor: { kind: 'system' } }, 'POST', `/api/tasks/${task.id}/stack-ask`, { stack: stack.id, card: 'c1', text: 'Why merge?' });
  assert.equal((r.body as { stack?: { id: string } }).stack?.id, stack.id);
  assert.deepEqual([store.getTask(task.id)!.status, store.getTask(task.id)!.remindAt], ['input', null]);
  assert.equal(sf.currentStack(task.id)!.cards[0].qa?.length, 1);
});

test('instructions typed on a whole stack card decide it (Skip with the text as note); a question keeps it open', async () => {
  const task = store.createTask({ prompt: 'Review PRs', cwd: dir, model: 'opus', title: 'Review' });
  sf.changeStack(task.id, { title: 'My stack', add: [
    { id: 'c1', question: 'Merge PR #1?', options: [{ label: 'Merge' }] },
    { id: 'c2', question: 'Merge PR #2?', options: [{ label: 'Merge' }] },
  ] });
  const stack = sf.currentStack(task.id)!;
  const person = { person: null as string | null, actor: { kind: 'system' as const } };
  // No small model in the test: the word rule reads it; the route is the same with a model.
  const r = await callApi(person, 'POST', `/api/tasks/${task.id}/stack-ask`, { stack: stack.id, card: 'c1', text: 'Ja, folg deiner Empfehlung' });
  assert.equal(r.status, 200);
  assert.equal((r.body as { decided?: boolean }).decided, true);
  const c1 = sf.currentStack(task.id)!.cards[0];
  assert.deepEqual([c1.state, c1.decision?.note, c1.qa], ['decided', 'Ja, folg deiner Empfehlung', undefined]);
  const q = await callApi(person, 'POST', `/api/tasks/${task.id}/stack-ask`, { stack: stack.id, card: 'c2', text: 'Was passiert ohne?' });
  assert.equal((q.body as { decided?: boolean }).decided, undefined);
  const c2 = sf.currentStack(task.id)!.cards[1];
  assert.deepEqual([c2.state, c2.qa?.length], ['open', 1]);
});
