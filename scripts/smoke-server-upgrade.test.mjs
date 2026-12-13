import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyUpgradeRecords } from './smoke-server-upgrade.mjs';

const fixture = {
  taskId: 'task-id', title: 'Upgrade task', cardId: 'card-id', summary: 'Upgrade card',
  todoId: 'todo-id', todoText: 'Upgrade to-do', botId: 'bot-id', botName: 'Upgrade Bot',
  slug: 'upgrade-vault', itemId: 'item-id', loginTitle: 'Upgrade login', password: 'synthetic fixture',
};

function responses() {
  return {
    'tasks/task-id': { title: fixture.title },
    'tasks/task-id/events': [{ id: fixture.cardId, kind: 'done', summary: fixture.summary }],
    todos: { todos: [{ id: fixture.todoId, text: fixture.todoText }] },
    bots: [{ id: fixture.botId, bot: { name: fixture.botName, budget: 0 } }],
    'passwords/upgrade-vault/items': { items: [{ id: fixture.itemId, title: fixture.loginTitle }] },
    'passwords/reveal': { secrets: { password: fixture.password } },
  };
}

function requestFor(records) {
  return async (path, body) => {
    assert.ok(Object.hasOwn(records, path), `unexpected request to ${path}`);
    if (path === 'passwords/reveal') assert.deepEqual(body, { slug: fixture.slug, id: fixture.itemId });
    return records[path];
  };
}

test('upgrade verification accepts preserved API records', async () => {
  await verifyUpgradeRecords(requestFor(responses()), fixture);
});

test('upgrade verification detects a changed or missing record in each category', async () => {
  for (const [path, value, error] of [
    ['tasks/task-id', { title: 'Changed' }, /task title/],
    ['tasks/task-id/events', [{ ...responses()['tasks/task-id/events'][0], hidden: 'rewound' }], /visible done card/],
    ['todos', { todos: [] }, /to-do text/],
    ['bots', [{ id: fixture.botId, bot: { name: fixture.botName, budget: 10 } }], /Bot budget/],
    ['passwords/upgrade-vault/items', { items: [] }, /vault item/],
    ['passwords/reveal', { secrets: { password: 'changed fixture' } }, /synthetic password is still decryptable/],
  ]) {
    await assert.rejects(verifyUpgradeRecords(requestFor({ ...responses(), [path]: value }), fixture), error);
  }
});
