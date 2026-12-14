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

test('the admin socket comes from the env file, else the unit, and only when it is a socket', async () => {
  const { adminSocket, overSocket } = await import('./smoke-server-upgrade.mjs');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const http = (await import('node:http')).default;
  const dir = mkdtempSync(join(tmpdir(), 'upgrade-smoke-'));
  const sock = join(dir, 'admin.sock');
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url, method: req.method, header: req.headers['x-taskdesk'], body });
      res.writeHead(req.url === '/api/missing' ? 404 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  await new Promise((r) => server.listen(sock, r));
  try {
    assert.equal(adminSocket(`TASKDESK_MODE=server\nTASKDESK_ADMIN_SOCKET=${sock}\n`, ''), sock);
    assert.equal(adminSocket('', `TASKDESK_MODE=server TASKDESK_ADMIN_SOCKET=${sock}`), sock);
    const plain = join(dir, 'plain');
    writeFileSync(plain, '');
    assert.equal(adminSocket(`TASKDESK_ADMIN_SOCKET=${plain}\n`, ''), null);
    assert.equal(adminSocket('', ''), null);
    assert.deepEqual(await overSocket(sock, 'passwords/reveal', { slug: 's', id: 'i' }), { ok: true });
    assert.deepEqual(seen[0], { url: '/api/passwords/reveal', method: 'POST', header: '1', body: '{"slug":"s","id":"i"}' });
    await assert.rejects(overSocket(sock, 'missing'), /HTTP 404/);
  } finally {
    server.close();
  }
});
