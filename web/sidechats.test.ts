import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forLists, linkTarget, mainOf, rollUp, sideChatsOf, stepChat, type SideTask } from './sidechats.ts';
import { viewOf } from './view.ts';

const t = (id: string, more: Partial<SideTask> = {}): SideTask => ({ id, createdAt: 0, status: 'input', busy: false, pending: null, ...more });

test('the lists show the main task, not its side chats', () => {
  const all = [t('m'), t('s1', { sideOf: 'm' }), t('x')];
  assert.deepEqual(forLists(all).map((x) => x.id), ['m', 'x']);
});

test('a side chat whose main task is gone shows as a task of its own', () => {
  assert.deepEqual(forLists([t('s1', { sideOf: 'gone' })]).map((x) => x.id), ['s1']);
});

test('a side chat that needs the person puts its main task under Needs you', () => {
  const [m] = forLists([t('m'), t('s1', { sideOf: 'm', pending: 'done' })]);
  assert.equal(m.asking, true);
});

test('a side chat that only finished leaves a working main task in Working', () => {
  const [m] = forLists([t('m', { status: 'working', busy: true }), t('s1', { sideOf: 'm', pending: 'done' })]);
  assert.equal(m.asking, undefined);
  assert.equal(viewOf(m), 'working');
  // between the main chat's own turns too
  assert.equal(rollUp(t('m', { status: 'working' }), [t('s', { pending: 'done' })]).asking, undefined);
});

test('an open card, a stop, an error or a limit in a side chat still pulls a working main task to Needs you', () => {
  const main = t('m', { status: 'working', busy: true });
  for (const side of [t('s', { asking: true }), t('s', { pending: 'ask' }), t('s', { pending: 'stopped' }), t('s', { pending: 'error' }), t('s', { pending: 'limit' })]) {
    const m = rollUp(main, [side]);
    assert.equal(m.asking, true, JSON.stringify(side));
    assert.equal(viewOf(m), 'input', JSON.stringify(side));
  }
});

test('a working side chat shows its idle main task as working, but never hides the main task\'s own result', () => {
  assert.equal(rollUp(t('m'), [t('s', { busy: true })]).busy, true);
  assert.equal(rollUp(t('m', { pending: 'done' }), [t('s', { busy: true })]).busy, false);
});

test('a side chat between its own turns (before its first turn, the orchestrator deciding) counts as working', () => {
  assert.equal(rollUp(t('m'), [t('s', { status: 'working' })]).busy, true);
  assert.equal(rollUp(t('m'), [t('s', { status: 'working', asking: true })]).asking, true);
});

test('archived side chats roll nothing up and are no tabs of an open main task', () => {
  const all = [t('m'), t('s1', { sideOf: 'm', status: 'archived', pending: 'done' })];
  assert.equal(forLists(all)[0].asking, undefined);
  assert.deepEqual(sideChatsOf(all[0], all), []);
});

test('an archived main task shows the side chats archived with it', () => {
  const all = [t('m', { status: 'archived' }), t('s1', { sideOf: 'm', status: 'archived' })];
  assert.deepEqual(sideChatsOf(all[0], all).map((x) => x.id), ['s1']);
});

test('tabs go oldest first; ⇧← / ⇧→ wrap around through the main chat', () => {
  const all = [t('m'), t('s2', { sideOf: 'm', createdAt: 2 }), t('s1', { sideOf: 'm', createdAt: 1 })];
  assert.deepEqual(sideChatsOf(all[0], all).map((x) => x.id), ['s1', 's2']);
  assert.equal(stepChat(all[0], all, 1).id, 's1');
  assert.equal(stepChat(all[1], all, 1).id, 'm');
  assert.equal(stepChat(all[0], all, -1).id, 's2');
  assert.equal(mainOf(all[1], all).id, 'm');
});

test('a link to a side chat opens that chat, with its main task as the list row (#1559)', () => {
  const all = [t('m'), t('s1', { sideOf: 'm' }), t('x')];
  const listed = forLists(all);
  const hit = linkTarget('s1', all, listed);
  assert.equal(hit?.open.id, 's1');
  assert.equal(hit?.row.id, 'm');
  assert.deepEqual([linkTarget('x', all, listed)?.open.id, linkTarget('x', all, listed)?.row.id], ['x', 'x']);
  assert.equal(linkTarget('gone', all, listed), null);
  // A task the lists do not show (a WhatsApp chat) still opens nothing.
  assert.equal(linkTarget('w', [...all, t('w')], listed), null);
});
