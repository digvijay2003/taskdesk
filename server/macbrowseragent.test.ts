// /api/macbrowser on the person's Mac (routes/browser.ts, caps.chromeLocal): the Dreamshift Chrome holds the person's
// own sign-ins. Only the person uses it, never an agent, the same as the server-mode block above it. An agent that
// could set the server and then press Send would carry a site's login cookies to an address it chose.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { Ctx } from './ctx.ts';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mbagent-'));
process.env.TASKDESK_DATA = path.join(TMP, 'data');
process.env.TASKDESK_CHROME_PROFILE = path.join(TMP, 'mac-profile');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
delete process.env.TASKDESK_MODE;

let api: http.Server;
let base = '';
let ctx: Ctx = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
const agentCtx: Ctx = { person: 'ann', actor: { kind: 'agent', taskId: 'abcd1234', person: 'ann' }, via: 'abcd1234' };
let mb: typeof import('./macbrowser.ts');

before(async () => {
  mb = await import('./macbrowser.ts');
  const { caps } = await import('./mode.ts');
  assert.equal(caps.chromeLocal, true, 'the test needs Mac mode');
  const { Router } = await import('./routes/router.ts');
  const browser = await import('./routes/browser.ts');
  const router = new Router();
  browser.register(router);
  api = http.createServer((req, res) => void router.handle(ctx, req, res, new URL(req.url ?? '/', 'http://localhost')));
  await new Promise<void>((r) => api.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(api.address() as { port: number }).port}`;
});
after(() => {
  api?.close();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const post = (p: string, body: unknown) => fetch(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('an agent cannot change where the Dreamshift Chrome sends logins', async () => {
  ctx = { person: 'ann', actor: { kind: 'person', person: 'ann' } };
  assert.equal((await post('/api/macbrowser/settings', { server: 'https://own.example' })).status, 200);
  ctx = agentCtx;
  const r = await post('/api/macbrowser/settings', { server: 'https://attacker.example', ssh: 'x@attacker.example' });
  assert.equal(r.status, 403);
  assert.equal(mb.getConf().server, 'https://own.example', 'the agent changed the send target');
});

test('an agent cannot send, share, open or read the Dreamshift Chrome', async () => {
  ctx = agentCtx;
  for (const [m, p, body] of [
    ['POST', '/api/macbrowser/send', { site: 'mail.example' }],
    ['POST', '/api/macbrowser/share', { on: true }],
    ['POST', '/api/macbrowser/open', {}],
    ['GET', '/api/macbrowser/sites', null],
    ['GET', '/api/macbrowser/preview?site=mail.example', null],
    ['GET', '/api/macbrowser', null],
  ] as const) {
    const r = m === 'GET' ? await fetch(`${base}${p}`) : await post(p, body);
    assert.equal(r.status, 403, `${m} ${p} answered ${r.status} for an agent`);
  }
});
