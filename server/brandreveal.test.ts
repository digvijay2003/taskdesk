// v0.6.0 rebrand reveal persistence: /api/settings/brand-revealed, /api/me, and fresh onboarding auto-reveal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-brandreveal-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { getSettings, saveSettings } = await import('./settings.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

test('POST /api/settings/brand-revealed saves per-person state and refuses agents', async () => {
  assert.equal(getSettings(null).brandRevealed, false);
  assert.equal(((await callApi(LOCAL_CTX, 'GET', '/api/me')).body as { brandRevealed?: boolean }).brandRevealed, false);

  assert.equal((await callApi({ ...LOCAL_CTX, via: 'task-1' }, 'POST', '/api/settings/brand-revealed', { revealed: true })).status, 403);
  assert.equal((await callApi(LOCAL_CTX, 'POST', '/api/settings/brand-revealed', { revealed: 'yes' })).status, 400);

  const ok = await callApi(LOCAL_CTX, 'POST', '/api/settings/brand-revealed', { revealed: true });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body, { brandRevealed: true });
  assert.equal(getSettings(null).brandRevealed, true);
  assert.equal(((await callApi(LOCAL_CTX, 'GET', '/api/me')).body as { brandRevealed?: boolean }).brandRevealed, true);

  const reset = await callApi(LOCAL_CTX, 'POST', '/api/settings/brand-revealed', { revealed: false });
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.body, { brandRevealed: false });
});

test('fresh install completing onboarding automatically sets brandRevealed to true', async () => {
  saveSettings({ onboardedAt: null, brandRevealed: false }, null);
  const r = await callApi(LOCAL_CTX, 'POST', '/api/settings', { onboarded: true });
  assert.equal(r.status, 200);
  assert.ok(getSettings(null).onboardedAt !== null);
  assert.equal(getSettings(null).brandRevealed, true);
});
