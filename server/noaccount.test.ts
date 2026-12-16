// A fresh shared server where nobody added a Claude account yet (the tour skipped, #1336, #1337): the first task says
// that no model is connected and where to connect one, never that an account "hit its usage limit". The real limit
// (an account there, but all limited) keeps its own text: runner.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-noaccount-'));
const data = path.join(dir, 'data');
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
const samHome = path.join(log, 'td-sam');
const kimHome = path.join(log, 'td-kim');
for (const d of [data, log, work, samHome, kimHome]) fs.mkdirSync(d, { recursive: true });
// A Claude token exported in the shell that runs the tests would count as the server's Claude login.
delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PEOPLE_HOME = log;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_CRASH_RETRIES = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_') && k !== 'TASKDESK_ACCOUNT_USAGE') delete process.env[k];
// Nothing may start: with no account no session runs (the wrapper would record it).
fs.writeFileSync(path.join(dir, 'sudo'), `#!/bin/bash\n[ "$1" = -n ] || exit 1\nshift\nexec "$@"\n`, { mode: 0o755 });
fs.writeFileSync(path.join(dir, 'taskdesk-as'), `#!/bin/bash\n[ "$1" = start ] && [ "$3" = git ] && exit 1\necho "$*" >> '${log}/started'\nexit 1\n`, { mode: 0o755 });
process.env.TASKDESK_RUNAS_SUDO = path.join(dir, 'sudo');
process.env.TASKDESK_RUNAS_WRAPPER = path.join(dir, 'taskdesk-as');
process.env.TASKDESK_CLAUDE = path.join(dir, 'taskdesk-as');

const person = (id: string, name: string, admin: boolean) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', 'Sam', true), person('kim', 'Kim', false)] }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Server' }));

const store = await import('./store.ts');
const { send } = await import('./runner.ts');
const { hasClaudeAccount, _resetRegistry } = await import('./accounts.ts');
const { NO_MODEL_TEXT } = await import('./loginfail.ts');
const { register } = await import('./routes/tasks.ts');
const { Router } = await import('./routes/router.ts');
const { asPerson } = await import('./settings.ts');
const { saveRegistry } = await import('./serveraccounts.ts');
const { writeToken, deleteToken } = await import('./tokenstore.ts');

function assertWaitingNoModel(taskId: string) {
  const after = store.getTask(taskId)!;
  assert.equal(after.pending, 'limit', 'waits, and goes on once an account is added');
  assert.equal(after.status, 'input');
  assert.equal(after.limitNoModel, true, 'the "Connect a model" banner, not "hit its usage limit"');
  assert.ok(!after.limitLogin, 'nothing expired either');
  const said = store.getEvents(taskId).filter((e) => e.kind === 'status').map((e) => (e.kind === 'status' ? e.text : '')).join('\n');
  assert.ok(said.includes(NO_MODEL_TEXT), said);
  assert.match(said, /Settings › AI providers/);
  assert.doesNotMatch(said, /usage limit|usage cap|all limited/i);
  assert.ok(!fs.existsSync(path.join(log, 'started')), 'no session started');
}

test('no Claude account on the server at all: "no model connected" with where to connect one, never a usage limit (#1336)', async () => {
  assert.equal(hasClaudeAccount('sam'), false);
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
  assertWaitingNoModel(task.id);
});

test('starting a task through POST /api/tasks with no provider account configured: "no model connected", never a usage limit (#1337)', async () => {
  const router = new Router();
  register(router);
  const raw = JSON.stringify({ prompt: 'hello from api', cwd: samHome });
  const req = Object.assign(Readable.from([Buffer.from(raw)]), { method: 'POST', url: '/api/tasks', headers: {} });
  let status = 0;
  let out = '';
  const res = {
    headersSent: false,
    writeHead: (code: number) => ((status = code), res),
    setHeader: () => res,
    end: (chunk?: unknown) => ((out += chunk ?? ''), res),
  };
  await asPerson('sam', () => router.handle({ person: 'sam', actor: { kind: 'person', person: 'sam' } }, req as never, res as never, new URL('http://localhost/api/tasks')));
  assert.equal(status, 200, out);
  const body = JSON.parse(out) as { id?: string };
  assert.ok(typeof body.id === 'string' && body.id.length > 0);
  try {
    await until('the API task waits with "no model connected"', () => {
      const cur = store.getTask(body.id!);
      return cur?.pending === 'limit' && cur.status === 'input';
    }, 5_000);
    assertWaitingNoModel(body.id);
  } finally {
    store.updateTask(body.id, { status: 'archived' });
  }
});

test('the model connected after that: the task goes on without a word about a usage limit (#1361)', async () => {
  const task = store.createTask({ prompt: 'p', cwd: work, model: 'opus', owner: 'sam', createdBy: { kind: 'person', person: 'sam' } });
  await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'sam' });
  assert.equal(store.getTask(task.id)!.limitNoModel, true);
  // A provider that answers nothing (the turn after the note ends at once; only the note counts here).
  fs.writeFileSync(path.join(data, 'providers.json'), JSON.stringify([
    { id: 'or-test', kind: 'openrouter', name: 'OpenRouter', baseUrl: 'http://127.0.0.1:9', key: 'OPENROUTER_API_KEY', models: ['z-ai/glm-5.4'] },
  ]));
  try {
    const { resumeLimited } = await import('./runner.ts');
    assert.ok(resumeLimited({ provider: 'or-test', model: 'z-ai/glm-5.4' }, true) >= 1);
    const notes = () => store.getEvents(task.id).filter((e) => e.kind === 'user' && e.by === 'system').map((e) => (e.kind === 'user' ? e.text : '')).join('\n');
    for (let i = 0; i < 100 && !notes(); i++) await new Promise((r) => setTimeout(r, 50));
    const note = notes();
    assert.match(note, /moved this chat to OpenRouter\. Continue where you stopped\./, note);
    assert.doesNotMatch(note, /usage limit/i);
  } finally {
    fs.rmSync(path.join(data, 'providers.json'), { force: true });
  }
});

test('second user with no account when another user has an unshared private Claude account: "no model connected", no session started (#1337)', async () => {
  for (const t of store.listTasks()) {
    if (t.status !== 'archived') store.updateTask(t.id, { status: 'archived' });
  }
  fs.rmSync(path.join(log, 'started'), { force: true });
  let taskId: string | undefined;
  try {
    saveRegistry({
      accounts: [
        { id: 'sam-private', label: 'SAM_PRIVATE', email: 'sam@example.com', plan: 'max', org: '', owner: 'sam', sharedWith: [] },
      ],
    });
    writeToken('sam-private', `sk-ant-oat01-${'x'.repeat(40)}`);
    _resetRegistry();
    assert.equal(hasClaudeAccount('sam'), true);
    assert.equal(hasClaudeAccount('kim'), false);
    const task = store.createTask({ prompt: 'p', cwd: kimHome, model: 'opus', owner: 'kim', createdBy: { kind: 'person', person: 'kim' } });
    taskId = task.id;
    await send(task.id, 'hello', 'continue', 'person', undefined, { person: 'kim' });
    assertWaitingNoModel(task.id);
  } finally {
    deleteToken('sam-private');
    saveRegistry({ accounts: [] });
    _resetRegistry();
    if (taskId) store.updateTask(taskId, { status: 'archived' });
  }
});
