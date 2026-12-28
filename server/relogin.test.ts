// Historical relogin-target guards (relogin.ts) and proactive refresh-token expiry warning (accounts.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-relogin-'));
fs.mkdirSync(path.join(dir, 'events'), { recursive: true });
process.env.TASKDESK_DATA = dir;

const store = await import('./store.ts');
const { blocksReloginProvider, codexReloginTargets } = await import('./relogin.ts');
const { EXPIRING_SOON_MS, expiryWarning } = await import('./accounts.ts');

test('historical Codex re-login tasks still avoid selecting the broken Codex account', () => {
  const task = store.createTask({
    prompt: 'Codex re-login for Bob.',
    cwd: dir,
    model: 'sonnet',
    provider: 'claude',
    title: 'Codex re-login',
  });
  store.updateTask(task.id, { codexReloginTargets: ['codex-2'] });
  assert.deepEqual(codexReloginTargets(task), ['codex-2']);
  assert.equal(blocksReloginProvider(task, { id: 'codex-2', kind: 'codex' }), true);
  assert.equal(blocksReloginProvider(task, { id: 'codex', kind: 'codex' }), false);
  assert.equal(blocksReloginProvider(task, { id: 'claude', kind: 'claude' }), false);
});

test('expiryWarning flags refresh tokens expiring within EXPIRING_SOON_MS (or already past) and ignores healthy ones', () => {
  const now = 1_800_000_000_000;
  assert.deepEqual(expiryWarning(null, now), { refreshTokenExpiresAt: null, expiringSoon: false });
  assert.deepEqual(expiryWarning(now + EXPIRING_SOON_MS + 60_000, now), { refreshTokenExpiresAt: now + EXPIRING_SOON_MS + 60_000, expiringSoon: false });
  assert.deepEqual(expiryWarning(now + EXPIRING_SOON_MS - 1_000, now), { refreshTokenExpiresAt: now + EXPIRING_SOON_MS - 1_000, expiringSoon: true });
  assert.deepEqual(expiryWarning(now - 1_000, now), { refreshTokenExpiresAt: now - 1_000, expiringSoon: true });
});
