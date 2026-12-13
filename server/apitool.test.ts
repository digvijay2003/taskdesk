// The `api` tool's list of app calls, read from web/api.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { appApiCalls } from './tools.ts';

test('the app calls are read from web/api.ts', () => {
  const calls = appApiCalls();
  assert.ok(calls.length > 40, `found ${calls.length}`);
  const add = calls.find((c) => c.name === 'addAccount');
  assert.deepEqual(add && { method: add.method, path: add.path }, { method: 'POST', path: '/api/accounts/add' });
  assert.ok(calls.some((c) => c.name === 'addAccountCode' && c.path.includes('/code')));
  // Calls without a type argument (`call('POST', …)`) count too: the scheduled-job calls are written that way.
  assert.ok(calls.some((c) => c.name === 'unscheduleJob' && c.path.includes('/unschedule')));
  assert.ok(calls.filter((c) => c.path.includes('sched')).length > 0);
  // A type argument with parentheses in it (`call<import('./team.ts').Me>(…)`) does not hide the call.
  assert.ok(calls.some((c) => c.name === 'me' && c.path === '/api/me'));
});

test('one line of api.ts gives name, method, path and arguments', () => {
  const src = "  rename: (id: string, title: string) => call<Task>('POST', `/api/tasks/${id}/rename`, { title }),\n  tasks: () => call<Task[]>('GET', '/api/tasks'),";
  assert.deepEqual(appApiCalls(src), [
    { name: 'rename', args: 'id: string, title: string', method: 'POST', path: '/api/tasks/${id}/rename' },
    { name: 'tasks', args: '', method: 'GET', path: '/api/tasks' },
  ]);
});

test('a call without a type argument is read too', () => {
  const src = "  pauseJob: (id: string, jobId: string) => call('POST', `/api/tasks/${id}/pause-job`, { jobId }),";
  assert.deepEqual(appApiCalls(src), [{ name: 'pauseJob', args: 'id: string, jobId: string', method: 'POST', path: '/api/tasks/${id}/pause-job' }]);
});

test('the api tool registers every route module of the HTTP server (except the person-only ones)', () => {
  const read = (f: string) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
  const served = [...read('./index.ts').matchAll(/import \* as \w+ from '\.\/routes\/(\w+)\.ts'/g)].map((m) => m[1]);
  const tool = new Set([...read('./tools.ts').matchAll(/import\('\.\/routes\/(\w+)\.ts'\)/g)].map((m) => m[1]));
  // errors: the window's own error reports; reports: bug reports the person sends; webhooks: person-only secret tokens; router: not a module of routes.
  const personOnly = new Set(['errors', 'reports', 'webhooks', 'peopleadmin', 'router']);
  assert.deepEqual(served.filter((m) => !personOnly.has(m) && !tool.has(m)), []);
});
