import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ARM_KEY, ARM_TTL_MS, armAutoAllow, autoAllow, disarmAutoAllow, isAutoAllowArmed, type AutoAllowInput } from './cuaautoallow.ts';

const off = { installed: true, accessibility: false, screenRecording: false };
const base: AutoAllowInput = { armed: true, cua: off, installState: 'done', pending: false };

test('opens the permission flow once the install started here has finished and a switch is still off', () => {
  assert.equal(autoAllow(base), 'open');
  assert.equal(autoAllow({ ...base, cua: { ...off, accessibility: true } }), 'open');
  assert.equal(autoAllow({ ...base, cua: { ...off, screenRecording: true } }), 'open');
  // Cua Driver was already there when Install was pressed (the installer answers `present`).
  assert.equal(autoAllow({ ...base, installState: 'present' }), 'open');
});

test('never opens without an install started on this screen (an app start, a reload, a driver already there)', () => {
  for (const installState of ['done', 'present', null, undefined] as const)
    assert.equal(autoAllow({ ...base, armed: false, installState }), 'wait');
});

test('waits while anything is still busy', () => {
  assert.equal(autoAllow({ ...base, installState: 'waiting' }), 'wait');
  assert.equal(autoAllow({ ...base, installState: 'running' }), 'wait');
  assert.equal(autoAllow({ ...base, pending: true }), 'wait');
  assert.equal(autoAllow({ ...base, cua: null }), 'wait');
  // The install is done but the permission probe has not seen the new driver yet.
  assert.equal(autoAllow({ ...base, cua: { ...off, installed: false } }), 'wait');
});

test('does not open when both switches are already on, nor after a failed install', () => {
  assert.equal(autoAllow({ ...base, cua: { installed: true, accessibility: true, screenRecording: true } }), 'disarm');
  assert.equal(autoAllow({ ...base, installState: 'failed' }), 'disarm');
  assert.equal(autoAllow({ ...base, installState: 'failed', cua: { ...off, installed: false } }), 'disarm');
});

test('opens at most once: AllowMac disarms on every verdict but wait, and only Install arms it', () => {
  const src = readFileSync(new URL('./AllowMac.tsx', import.meta.url), 'utf8');
  // The effect disarms before it acts, so a second render cannot open it again.
  assert.match(src, /if \(verdict === 'wait'\) return;\s*disarmAutoAllow\(armStore\(\)\);\s*if \(verdict === 'open'\) void actOnCua\(true\);/);
  // Arming happens only on the install path (isInstalled false), never by the permission flow itself.
  assert.match(src, /const arm = \(state\?: InstallState\) => \{ if \(!isInstalled && \(installing\(state\) \|\| installed\(state\)\)\) armAutoAllow\(armStore\(\)\); \};/);
  const arms = src.match(/\barmAutoAllow\(/g) ?? [];
  assert.equal(arms.length, 1);
  // The effect reads the arming from the window's storage, not from module state that a reload of the page loses.
  assert.match(src, /armed: isAutoAllowArmed\(armStore\(\)\)/);
  assert.doesNotMatch(src, /let autoAllowArmed/);
  assert.match(src, /return window\.sessionStorage;/);
});

// A Mac whose desktop app is joined to a server shows the server's page: a new build on the server reloads it at the
// first 15 s without input (App.tsx), and the minute of waiting for the install is the first such moment of the tour.
// An arming kept only in the page's module state died with that reload, so the install ended without the flow.
function memoryStore() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) };
}

test('the arming survives a reload of the page in the same window (a server-joined Mac whose server updated)', () => {
  const tab = memoryStore(); // sessionStorage: the same for every load of the page in this window
  armAutoAllow(tab, 1_000);
  // The page loads again (its module state is gone); the window's storage is still there.
  assert.equal(isAutoAllowArmed(tab, 61_000), true);
  assert.equal(autoAllow({ ...base, armed: isAutoAllowArmed(tab, 61_000) }), 'open');
  disarmAutoAllow(tab);
  assert.equal(isAutoAllowArmed(tab, 62_000), false);
});

test('a new window or an app start is never armed, and an old arming runs out', () => {
  assert.equal(isAutoAllowArmed(memoryStore()), false);
  assert.equal(isAutoAllowArmed(null), false);
  const tab = memoryStore();
  armAutoAllow(tab, 1_000);
  assert.equal(isAutoAllowArmed(tab, 1_000 + ARM_TTL_MS), false);
  // A clock that went back, or something else under the key: not armed.
  assert.equal(isAutoAllowArmed(tab, 0), false);
  tab.setItem(ARM_KEY, 'x');
  assert.equal(isAutoAllowArmed(tab, 2_000), false);
  // A storage that throws (blocked): nothing armed, nothing thrown.
  const broken = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
  armAutoAllow(broken);
  disarmAutoAllow(broken);
  assert.equal(isAutoAllowArmed(broken), false);
});
