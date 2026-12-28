// Settings › Team on a server for one person (no people.json): GET /api/people-admin answers with that person alone and
// the commands that make it a team server (`solo`); everything else stays refused there, and agents get nothing.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-people-solo-'));
const { Router } = await import('./routes/router.ts');
const { register } = await import('./routes/peopleadmin.ts');
const { saveSettings } = await import('./settings.ts');
type Ctx = import('./ctx.ts').Ctx;

const router = new Router();
register(router);
let ctx: Ctx = { person: null, actor: { kind: 'system' } };
const srv = http.createServer((req, res) => void router.handle(ctx, req, res, new URL(req.url ?? '/', 'http://127.0.0.1')));
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
after(() => srv.close());
const call = async (method: string, p: string) => {
  const r = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}${p}`, { method, ...(method === 'POST' ? { body: '{}', headers: { 'content-type': 'application/json' } } : {}) });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};

test('a server for one person: Team shows that person and the commands to make it a team server', async () => {
  saveSettings({ name: 'Ana' }, null);
  const r = await call('GET', '/api/people-admin');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.people, [{ id: 'owner', name: 'Ana', admin: true }]);
  assert.equal(r.body.me, 'owner');
  assert.equal(r.body.mesh, false);
  assert.deepEqual(r.body.status, { installed: false });
  const solo = r.body.solo as { commands: string[] };
  assert.equal(solo.commands.length, 2);
  assert.match(solo.commands[0], /^sudo TASKDESK_OWNER_ID=owner TASKDESK_OWNER_NAME='Ana' WITH_HARDEN=0 \/opt\/taskdesk-deploy\/scripts\/server\/mesh-first\.sh$/);
  assert.ok(solo.commands[1].includes(`${os.homedir()}/Source/. /home/td-owner/Source/`));
});

test('a server for one person: adding, changing or removing a person stays refused, and an agent sees nothing', async () => {
  assert.equal((await call('POST', '/api/people-admin')).status, 404);
  assert.equal((await call('POST', '/api/people-admin/owner')).status, 404);
  assert.equal((await call('DELETE', '/api/people-admin/owner')).status, 404);
  ctx = { person: null, actor: { kind: 'system' }, via: 'task-1' };
  assert.equal((await call('GET', '/api/people-admin')).status, 403);
  ctx = { person: null, actor: { kind: 'system' } };
});
