import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forkedTitle, loadRetryMs, mergeLoaded, mergeSome } from './tasksync.ts';

const t = (id: string, createdAt: number, updatedAt: number, status = 'input') => ({ id, createdAt, updatedAt, status });

test('the loaded list replaces a stale one: missing tasks come back, gone ones go', () => {
  const live = [t('a', 1, 5, 'working'), t('gone', 1, 2)];
  const loaded = [t('new1', 10, 12), t('a', 1, 9, 'input')];
  assert.deepEqual(mergeLoaded(live, loaded, 20), loaded);
});

test('a live change newer than the load keeps the live copy', () => {
  const live = [t('a', 1, 30, 'input')];
  const loaded = [t('a', 1, 25, 'working')];
  assert.equal(mergeLoaded(live, loaded, 20)[0].status, 'input');
});

test('equal times: the loaded copy wins', () => {
  const live = [t('a', 1, 25, 'working')];
  const loaded = [t('a', 1, 25, 'input')];
  assert.equal(mergeLoaded(live, loaded, 20)[0].status, 'input');
});

test('a task created while the load ran stays; an old one the load lacks goes', () => {
  const live = [t('made', 21, 21), t('old', 5, 5)];
  const loaded = [t('x', 1, 1)];
  assert.deepEqual(mergeLoaded(live, loaded, 20).map((x) => x.id), ['made', 'x']);
});

test('retry waits grow and stop at 30 s', () => {
  assert.deepEqual([0, 1, 2, 5, 10].map(loadRetryMs), [1000, 2000, 4000, 30_000, 30_000]);
});

test('a list without the archive keeps the archived tasks the app has; the load wins where it has one', () => {
  const live = [t('arch', 1, 5, 'archived'), t('back', 1, 5, 'archived'), t('open', 1, 5)];
  const loaded = [t('back', 1, 9, 'input')];
  const out = mergeLoaded(live, loaded, 20, false);
  assert.deepEqual(out.map((x) => `${x.id}:${x.status}`), ['arch:archived', 'back:input']);
  // The whole list (older callers) still drops what it lacks.
  assert.deepEqual(mergeLoaded(live, loaded, 20).map((x) => x.id), ['back']);
});

test('a slim load keeps the session details of the live copy', () => {
  const live = [{ ...t('a', 1, 5), commands: ['c'], mcp: { m: 1 } }];
  const loaded = [{ ...t('a', 1, 6, 'working'), mcp: { m: 2 } }];
  const out = mergeLoaded(live, loaded, 20, false)[0] as Record<string, unknown>;
  assert.deepEqual(out.commands, ['c']);
  assert.deepEqual(out.mcp, { m: 2 });
  assert.equal(out.status, 'working');
});

test('mergeSome: a page adds new tasks and replaces older copies, never a newer live one', () => {
  const live = [t('a', 1, 5, 'archived'), t('b', 1, 9)];
  const out = mergeSome(live, [t('a', 1, 6, 'archived'), t('b', 1, 2, 'archived'), t('c', 1, 1, 'archived')]);
  assert.deepEqual(out.map((x) => `${x.id}:${x.updatedAt}`), ['a:6', 'b:9', 'c:1']);
  assert.equal(mergeSome(live, []), live);
});

test('a slim reload at the same updatedAt keeps full archived prompt and brief', () => {
  const fullPrompt = 'x'.repeat(900);
  const fullBrief = 'b'.repeat(750);
  const live = [{ ...t('a', 1, 10, 'archived'), prompt: fullPrompt, brief: fullBrief, commands: ['c'] }];
  const slim = [{ ...t('a', 1, 10, 'archived'), prompt: fullPrompt.slice(0, 600), brief: fullBrief.slice(0, 600) }];

  const afterLoaded = mergeLoaded(live, slim, 20, false)[0] as Record<string, unknown>;
  assert.equal(afterLoaded.prompt, fullPrompt);
  assert.equal(afterLoaded.brief, fullBrief);
  assert.deepEqual(afterLoaded.commands, ['c']);

  const afterSome = mergeSome(live, slim)[0] as Record<string, unknown>;
  assert.equal(afterSome.prompt, fullPrompt);
  assert.equal(afterSome.brief, fullBrief);

  // When updatedAt advances, the newer server copy wins even if shorter.
  const edited = [{ ...t('a', 1, 11, 'archived'), prompt: 'short', brief: 'short' }];
  const afterEdit = mergeLoaded(live, edited, 20, false)[0] as Record<string, unknown>;
  assert.equal(afterEdit.prompt, 'short');
  assert.equal(afterEdit.brief, 'short');
});

test('mergeLoaded and mergeSome deduplicate ids including cross-list archived/loaded overlap', () => {
  const live = [t('a', 1, 6, 'archived'), t('a', 1, 5, 'archived'), t('arch', 1, 5, 'archived'), t('arch', 1, 4, 'archived')];
  const loaded = [t('a', 1, 10, 'input'), t('a', 1, 8, 'input'), t('b', 1, 7, 'input')];
  const merged = mergeLoaded(live, loaded, 20, false);
  assert.deepEqual(merged.map((x) => `${x.id}:${x.status}:${x.updatedAt}`), ['arch:archived:5', 'a:input:10', 'b:input:7']);

  const paged = mergeSome([...merged, t('arch', 1, 4, 'archived')], [t('c', 1, 3, 'archived'), t('c', 1, 2, 'archived'), t('a', 1, 1, 'archived')]);
  assert.deepEqual(paged.map((x) => `${x.id}:${x.updatedAt}`), ['arch:5', 'a:10', 'b:7', 'c:3']);
});

test('a fork keeps its marker, and a whole emoji, at the title limit', () => {
  assert.equal(forkedTitle('Fix login'), 'Fix login (fork)');
  // A title longer than the limit: the marker stays (at most 90 characters).
  assert.equal(forkedTitle('a'.repeat(120)), `${'a'.repeat(83)} (fork)`);
  // The limit inside an emoji: one character fewer, never half a surrogate pair.
  const cut = forkedTitle(`${'a'.repeat(82)}📅rest`);
  assert.equal(cut, `${'a'.repeat(82)} (fork)`);
  assert.ok(!/[\uD800-\uDBFF]/.test(cut));
});
