// The phone's allowlist (mobile.ts `allowed`): the limit row may switch the account and start a re-login, and the
// usage page may add a Claude account; nothing else of the accounts API (sharing, order, deleting, tokens).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { allowed } = await import('./mobile.ts');
const ok = (method: string, path: string) => allowed(method, path.split('/').filter(Boolean));

test('the phone may switch the account and sign one in again', () => {
  assert.equal(ok('GET', '/api/accounts'), true);
  assert.equal(ok('POST', '/api/accounts/switch'), true);
  assert.equal(ok('POST', '/api/accounts/acct-1/relogin'), true);
});

test('the phone may add a Claude account: start, state, code, cancel', () => {
  assert.equal(ok('POST', '/api/accounts/add'), true);
  assert.equal(ok('POST', '/api/accounts/add/flow-1'), true);
  assert.equal(ok('POST', '/api/accounts/add/flow-1/code'), true);
  assert.equal(ok('POST', '/api/accounts/add/flow-1/cancel'), true);
});

test('the rest of the accounts API stays off the phone', () => {
  for (const [m, p] of [
    ['GET', '/api/accounts/switch'],
    ['GET', '/api/accounts/acct-1/relogin'],
    ['POST', '/api/accounts'],
    ['POST', '/api/accounts/login'],
    ['POST', '/api/accounts/order'],
    ['GET', '/api/accounts/add'],
    ['GET', '/api/accounts/add/x'],
    ['POST', '/api/accounts/add/x/other'],
    ['POST', '/api/accounts/add/x/code/y'],
    ['POST', '/api/accounts/acct-1/check'],
    ['POST', '/api/accounts/acct-1/sharing'],
    ['POST', '/api/accounts/acct-1/delete'],
    ['POST', '/api/accounts/acct-1/env-removed'],
    ['POST', '/api/accounts/switch/x'],
    ['POST', '/api/accounts/acct-1/relogin/x'],
    ['POST', '/api/account'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone may set its own Working chip and language', () => {
  assert.equal(ok('POST', '/api/settings/lean'), false, 'Lean mode is gone: it is the only mode');
  assert.equal(ok('POST', '/api/settings/working-chip'), true);
  assert.equal(ok('GET', '/api/settings/working-chip'), false);
  assert.equal(ok('POST', '/api/settings/language'), true);
  assert.equal(ok('POST', '/api/settings'), false);
  assert.equal(ok('POST', '/api/settings/other'), false);
});

test('the phone may read and save the favourite models, not the other settings', () => {
  assert.equal(ok('GET', '/api/settings/favorites'), true);
  assert.equal(ok('POST', '/api/settings/favorites'), true);
  assert.equal(ok('DELETE', '/api/settings/favorites'), false);
  assert.equal(ok('GET', '/api/settings'), false);
});

test('the phone reports its time zone through the dedicated write route', () => {
  assert.equal(ok('POST', '/api/settings/time-zone'), true);
  assert.equal(ok('GET', '/api/settings/time-zone'), false);
  assert.equal(ok('POST', '/api/settings/time-zone/other'), false);
});

test('the phone reads the Bots list, nothing more of the Bots API', () => {
  assert.equal(ok('GET', '/api/bots'), true);
  assert.equal(ok('POST', '/api/bots'), false);
  assert.equal(ok('GET', '/api/bots/x'), false);
});

test('the phone manages a Bot: settings, End Bot, rename, its routines', () => {
  for (const a of ['bot', 'rename', 'pause-job', 'resume-job', 'run-job']) assert.equal(ok('POST', `/api/tasks/t1/${a}`), true, a);
  for (const a of ['unschedule', 'delete', 'command', 'terminal']) assert.equal(ok('POST', `/api/tasks/t1/${a}`), false, a);
});

test('the phone starts a task that waits for room and says the computer closes', () => {
  assert.equal(ok('POST', '/api/tasks/t1/start-now'), true);
  assert.equal(ok('GET', '/api/tasks/t1/start-now'), false);
  assert.equal(ok('POST', '/api/mac/closing'), true);
});

test('the phone reads providers, adds one (the route lets only an admin add more than a default) and sets a key', () => {
  assert.equal(ok('GET', '/api/providers'), true);
  assert.equal(ok('POST', '/api/providers'), true);
  // A single computer: the key goes into its Keychain (providers.ts setLocalKey). A single-user server (the CI's server
  // mode run) takes keys only in its env file, so there it stays off the phone.
  assert.equal(ok('POST', '/api/providers/openrouter/key'), process.env.TASKDESK_MODE !== 'server');
  for (const [m, p] of [
    ['POST', '/api/providers/openrouter'],
    ['POST', '/api/providers/openrouter/delete'],
    ['POST', '/api/providers/antigravity/login'],
    ['POST', '/api/providers/openrouter/refresh'],
    ['GET', '/api/providers/openrouter/open-models'],
  ] as const) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone reads the models and sets the model of a task, nothing more', () => {
  assert.equal(ok('GET', '/api/models'), true);
  assert.equal(ok('POST', '/api/models'), false);
  assert.equal(ok('GET', '/api/models/x'), false);
  assert.equal(ok('POST', '/api/tasks/t1/model'), true);
  assert.equal(ok('POST', '/api/tasks/t1/traits'), true);
  assert.equal(ok('GET', '/api/tasks/t1/traits'), false);
  assert.equal(ok('POST', '/api/tasks/t1/context'), false);
});

test('the phone may read the Usage page, not pick a plan', () => {
  assert.equal(ok('GET', '/api/usage'), true);
  assert.equal(ok('POST', '/api/usage'), false);
  assert.equal(ok('POST', '/api/usage/plan'), false);
  assert.equal(ok('GET', '/api/usage/plan'), false);
});

test('the phone may turn a task\'s priority on and off', () => {
  assert.equal(ok('POST', '/api/tasks/t1/priority'), true);
  assert.equal(ok('GET', '/api/tasks/t1/priority'), false);
});

test('the phone may compact a task (the iPhone\'s Compact session)', () => {
  assert.equal(ok('POST', '/api/tasks/abc12345/compact'), true);
});

test('the phone reads, adds and changes issues; groups, labels, delete and the Linear import stay on the web', () => {
  assert.equal(ok('GET', '/api/issues'), true);
  assert.equal(ok('POST', '/api/issues'), true);
  assert.equal(ok('GET', '/api/issues/TAS-2'), true);
  assert.equal(ok('POST', '/api/issues/TAS-2'), true);
  for (const [m, p] of [
    ['DELETE', '/api/issues/TAS-2'],
    ['POST', '/api/issues/groups'],
    ['POST', '/api/issues/groups/g1'],
    ['POST', '/api/issues/labels'],
    ['DELETE', '/api/issues/labels/bug'],
    ['POST', '/api/issues/restore'],
    ['POST', '/api/issues/import/linear'],
    ['GET', '/api/issues/TAS-2/extra'],
  ]) assert.equal(ok(m, p), false, `${m} ${p}`);
});

test('the phone may cancel a voice message that transcribes and transcribe one again (#1254)', () => {
  assert.equal(ok('POST', '/api/tasks/t1/voice-cancel'), true);
  assert.equal(ok('POST', '/api/tasks/t1/voice-retry'), true);
  assert.equal(ok('GET', '/api/tasks/t1/voice-cancel'), false);
  assert.equal(ok('POST', '/api/tasks/t1/voice-cancel/x'), false);
});

test('the phone may upload a recording and wait for its text (dictation), nothing else of /api/voice', () => {
  assert.equal(ok('POST', '/api/voice'), true);
  assert.equal(ok('GET', '/api/voice/0f6a3c1e-1111-4222-8333-944455566677/text'), true);
  assert.equal(ok('GET', '/api/voice'), false);
  assert.equal(ok('POST', '/api/voice/0f6a3c1e-1111-4222-8333-944455566677/text'), false);
  assert.equal(ok('GET', '/api/voice/0f6a3c1e-1111-4222-8333-944455566677'), false);
});

test('the phone may read its dictation status (its speech languages), and post audio and clean-ups', () => {
  assert.equal(ok('GET', '/api/dictate'), true);
  assert.equal(ok('POST', '/api/dictate'), true);
  assert.equal(ok('POST', '/api/dictate/cleanup'), true);
  assert.equal(ok('GET', '/api/dictate/cleanup'), false);
  assert.equal(ok('DELETE', '/api/dictate'), false);
});

test('phone builds in the stores can still reach their core routes', () => {
  for (const [method, path] of [
    ['GET', '/api/me'],
    ['GET', '/api/folders'],
    ['GET', '/api/models'],
    ['GET', '/api/track'],
    ['GET', '/api/server-update'],
    ['POST', '/api/tasks'],
    ['POST', '/api/tasks/task-1/seen'],
    ['POST', '/api/voice'],
    ['POST', '/api/upload'],
  ]) assert.equal(ok(method, path), true, `${method} ${path}`);
});

test('the phone may read the brief of a Connect, nothing else of the connectors API', () => {
  assert.equal(ok('GET', '/api/connectors/prompt'), true);
  for (const [m, p] of [
    ['POST', '/api/connectors/prompt'],
    ['GET', '/api/connectors'],
    ['POST', '/api/connectors/add'],
    ['GET', '/api/connectors/keys'],
    ['GET', '/api/connectors/prompt/x'],
  ]) assert.equal(ok(m, p), false, `${m} ${p}`);
});
