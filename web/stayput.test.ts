import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentCommandAllowed, agentTarget, openOnRaise } from './stayput.ts';

test('an agent never runs a command that leaves the open task', () => {
  for (const id of ['next', 'prev', 'new', 'side-chat', 'nav-back']) assert.equal(agentCommandAllowed(id, 'a'), false, id);
  for (const id of ['panel', 'links', 'artifact', 'browser']) assert.equal(agentCommandAllowed(id, 'a'), true, id);
});

test('an agent runs only view commands: never a setting, an approval or an unknown command', () => {
  for (const id of ['mac-auto', 'mac-guard', 'mac-guard-forget', 'update', 'archive', 'terminal', 'no-such-command', ''])
    for (const open of ['a', null]) assert.equal(agentCommandAllowed(id, open), false, `${id} ${open}`);
  assert.equal(agentCommandAllowed('settings', null), true);
});

test('an agent shows another task only when nothing (or that task) is open', () => {
  assert.equal(agentTarget('b', 'a'), null);
  assert.equal(agentTarget('a', 'a'), 'a');
  assert.equal(agentTarget('b', null), 'b');
});

test('the window coming to the front opens the task only when no other task is open', () => {
  const has = (id: string) => id === 'a' || id === 'b';
  assert.equal(openOnRaise('b', 'a', has), false);
  assert.equal(openOnRaise('b', null, has), true);
  assert.equal(openOnRaise('b', 'b', has), true);
  assert.equal(openOnRaise('b', 'gone', has), true);
});

test('an agent binds keys only to view and navigation actions, never to a person-only one', async () => {
  const { AGENT_KEY_ACTIONS } = await import('./stayput.ts');
  const { KEYMAP } = await import('./keymap.data.ts');
  const ids = new Set(KEYMAP.map((a) => a.id));
  for (const id of AGENT_KEY_ACTIONS) assert.ok(ids.has(id), `${id} is no keymap action`);
  for (const id of ['taskdesk.computer-auto', 'taskdesk.update', 'task.archive', 'task.stop', 'todos.delete', 'scheduled.delete', 'cards.pick', 'reply.send', 'settings.key-reveal', 'taskdesk.awake'])
    assert.equal(AGENT_KEY_ACTIONS.has(id), false, id);
});
