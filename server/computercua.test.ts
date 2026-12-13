// Which Cua connector a task gets on the person's computer, and what a computer may start for it (computercua.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuaConnector, localCuaReady, spawnAllowed } from './computercua.ts';

const base = { platform: null, present: true, online: true, caps: [] as string[], auto: true };

test('a Mac gets cua_mac while the person lets it run without asking, also while it is away', () => {
  assert.equal(cuaConnector({ ...base, platform: 'mac', caps: ['spawn', 'resume'] }), 'cua_mac');
  assert.equal(cuaConnector({ ...base, platform: 'mac', online: false, caps: [] }), 'cua_mac');
  assert.equal(cuaConnector({ ...base, platform: null, online: false }), 'cua_mac', 'older pairings are Macs');
  assert.equal(cuaConnector({ ...base, platform: 'mac', auto: false }), null);
  assert.equal(cuaConnector({ ...base, platform: 'mac', present: false }), null);
});

test('a Windows PC or a Linux desktop gets cua_pc only while connected with the driver there', () => {
  assert.equal(cuaConnector({ ...base, platform: 'windows', caps: ['resume', 'cua'] }), 'cua_pc');
  assert.equal(cuaConnector({ ...base, platform: 'linux', caps: ['spawn', 'resume', 'cua'] }), 'cua_pc');
  assert.equal(cuaConnector({ ...base, platform: 'windows', caps: ['resume'] }), null, 'not installed yet');
  assert.equal(cuaConnector({ ...base, platform: 'linux', caps: ['spawn', 'resume'] }), null);
  assert.equal(cuaConnector({ ...base, platform: 'windows', caps: ['resume', 'cua'], online: false }), null, 'offline');
  assert.equal(cuaConnector({ ...base, platform: 'windows', caps: ['resume', 'cua'], auto: false }), null, 'the person did not allow it without asking');
});

test('spawn: everything with `spawn`; with only `cua` exactly cua-driver mcp', () => {
  assert.equal(spawnAllowed(['spawn', 'resume'], { argv: ['claude', '-p'] }), true);
  assert.equal(spawnAllowed(['spawn'], { argv: [], script: 'echo hi' }), true);
  assert.equal(spawnAllowed(['resume', 'cua'], { argv: ['cua-driver', 'mcp'] }), true);
  assert.equal(spawnAllowed(['resume', 'cua'], { argv: ['cua-driver', 'mcp', '--socket', 'x'] }), false);
  assert.equal(spawnAllowed(['resume', 'cua'], { argv: ['cua-driver', 'serve'] }), false);
  assert.equal(spawnAllowed(['resume', 'cua'], { argv: ['powershell.exe'] }), false);
  assert.equal(spawnAllowed(['resume', 'cua'], { argv: ['cua-driver', 'mcp'], script: 'calc.exe' }), false);
  assert.equal(spawnAllowed(['resume'], { argv: ['cua-driver', 'mcp'] }), false, 'no driver, nothing');
});

test('computer use turned off: no Cua connector, whatever the computer can do', () => {
  assert.equal(cuaConnector({ platform: 'mac', present: true, online: true, caps: ['spawn'], auto: true, allowed: false }), null);
  assert.equal(cuaConnector({ platform: 'windows', present: true, online: true, caps: ['cua'], auto: true, allowed: false }), null);
  assert.equal(cuaConnector({ platform: 'mac', present: true, online: true, caps: ['spawn'], auto: true, allowed: true }), 'cua_mac');
});

test('a Mac\'s own sessions start Cua Driver only with computer use on and both permissions granted (#1373)', () => {
  const all = { installed: true, accessibility: true, screenRecording: true };
  assert.equal(localCuaReady({ on: true, perms: all }), true);
  // Its daemon without the permissions opens Cua Driver's setup window and the Accessibility prompt, again after each kill.
  assert.equal(localCuaReady({ on: true, perms: { ...all, accessibility: false } }), false);
  assert.equal(localCuaReady({ on: true, perms: { ...all, screenRecording: false } }), false);
  assert.equal(localCuaReady({ on: true, perms: { installed: false, accessibility: false, screenRecording: false } }), false);
  // The status could not be read: not started.
  assert.equal(localCuaReady({ on: true, perms: null }), false);
  // Turned off (a no, or Skip on the permissions screen): never, even with both granted.
  assert.equal(localCuaReady({ on: false, perms: all }), false);
});
