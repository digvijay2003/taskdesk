// An ACP agent's status as the person sees it and as Automatic reads it: goose before `goose configure` needs a setup,
// not "does not start" (#5786); Automatic and the fallback start only on an agent whose status is ready (#5787);
// Check again (a status call with `refresh`) probes again instead of the answer kept 10 minutes (#5803); the agent's
// default model is one row with its own name, not a second row named like that model (#5802).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-acpstatus-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
fs.mkdirSync(process.env.TASKDESK_DATA, { recursive: true });
// No Claude login anywhere: a single-user server with an empty home.
process.env.HOME = path.join(dir, 'home');
fs.mkdirSync(process.env.HOME, { recursive: true });
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_CLAUDE = '/nonexistent/claude';
fs.writeFileSync(
  path.join(process.env.TASKDESK_DATA, 'providers.json'),
  JSON.stringify([
    { id: 'grok-build', kind: 'acp', name: 'Grok Build', agent: 'grok-build', models: [''] },
    { id: 'goose', kind: 'acp', name: 'goose', agent: 'goose', models: [''] },
  ]),
);

// One fake agent for both: what it answers comes from a file the test writes (ok, signed-out, goose-unset).
const mode = path.join(dir, 'mode');
const starts = path.join(dir, 'starts.log');
const bin = path.join(dir, 'fake-agent');
fs.writeFileSync(
  bin,
  `#!${process.execPath}
const fs = require('node:fs');
const readline = require('node:readline');
fs.appendFileSync(${JSON.stringify(starts)}, 'start\\n');
const mode = fs.readFileSync(${JSON.stringify(mode)}, 'utf8').trim();
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') {
    if (mode === 'signed-out') send({ id: m.id, error: { code: -32000, message: 'Authentication required' } });
    else if (mode === 'goose-unset') send({ id: m.id, error: { code: -32603, message: 'Internal error', data: 'Failed to resolve provider and model: Configuration value not found: GOOSE_PROVIDER' } });
    else send({ id: m.id, result: { sessionId: 's1', models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'Model One' }, { modelId: 'm2', name: 'Model Two' }] } } });
  } else if (m.id !== undefined) send({ id: m.id, result: {} });
});
`,
  { mode: 0o755 },
);
process.env.TASKDESK_ACP_GROK_BUILD_BIN = bin;
process.env.TASKDESK_ACP_GOOSE_BIN = bin;
const setMode = (m: string) => fs.writeFileSync(mode, m);
const started = () => (fs.existsSync(starts) ? fs.readFileSync(starts, 'utf8').trim().split('\n').length : 0);

const providers = await import('./providers.ts');
const ready = await import('./modelready.ts');
const { forgetProbe } = await import('./acpprobe.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const grok = () => providers.getProvider('grok-build');
const goose = () => providers.getProvider('goose');

test('goose without a provider set up: a setup to do, like a sign-in, not "does not start" (#5786)', async () => {
  setMode('goose-unset');
  const st = await providers.providerStatus(goose(), null, { refresh: true });
  assert.equal(st.ready, false);
  assert.match(st.status, /^Not signed in: /);
  assert.doesNotMatch(st.status, /does not start|Internal error/);
});

test('Automatic starts only on an agent that is signed in (#5787)', async () => {
  forgetProbe('grok-build');
  // Never checked and never worked for the person: not ready.
  assert.equal(ready.looksReady(grok(), null), false);
  assert.equal(ready.autoStart(null), null);
  // Its status says signed out: still not ready.
  setMode('signed-out');
  assert.equal((await providers.providerStatus(grok(), null, { refresh: true })).ready, false);
  assert.equal(ready.looksReady(grok(), null), false);
  assert.equal(ready.autoStart(null), null);
  // Signed in: Automatic starts on it.
  setMode('ok');
  assert.equal((await providers.providerStatus(grok(), null, { refresh: true })).ready, true);
  assert.equal(ready.looksReady(grok(), null), true);
  assert.deepEqual(ready.autoStart(null), { provider: 'grok-build', model: '' });
  // A finished turn clears the probe: what worked before still counts until the next check.
  forgetProbe('grok-build');
  assert.equal(ready.looksReady(grok(), null), true);
});

test('Check again probes the agent again; a plain status call keeps the answer (#5803)', async () => {
  setMode('signed-out');
  assert.equal((await providers.providerStatus(grok(), null, { refresh: true })).ready, false);
  const before = started();
  // Signed in outside the sign-in terminal: a plain call still has the kept answer, without starting the agent.
  setMode('ok');
  assert.equal((await providers.providerStatus(grok(), null)).ready, false);
  assert.equal(started(), before);
  // Check again: a fresh probe.
  assert.equal((await providers.providerStatus(grok(), null, { refresh: true })).ready, true);
  assert.equal(started(), before + 1);
});

test("an agent's default model shows once by its name, the default row says it is the default (#5802)", async () => {
  setMode('ok');
  await providers.providerStatus(grok(), null, { refresh: true });
  const models = await providers.providerModels(grok(), null);
  const labels = models.map((m) => m.label);
  assert.equal(new Set(labels).size, labels.length, `no two rows with one name: ${labels.join(', ')}`);
  assert.deepEqual(models.find((m) => m.id === ''), { provider: 'grok-build', id: '', label: 'Default (Model One)' });
  assert.equal(models.find((m) => m.id === 'm1')?.label, 'Model One');
  assert.equal(models.find((m) => m.id === 'm1')?.isDefault, true);
});

test('a client without loginMethods still gets the first sign-in command as loginCommand', async () => {
  setMode('signed-out');
  const st = await providers.providerStatus(grok(), null, { refresh: true });
  assert.equal(st.ready, false);
  assert.ok(st.loginCommand, 'loginCommand is sent');
  assert.match(st.loginCommand!, /'login' '--device-auth'$/);
  assert.equal(st.loginMethods.find((m) => m.kind === 'terminal')?.command, st.loginCommand);
});
