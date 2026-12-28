import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CALM_MS, NOTICE_MS, calmState, gatewayDown, lastRestart, noteRestart } from './restartnotice.ts';

const at = 1_800_000_000_000;

test('calmState: an announced update reads "updating" until CALM_MS, then the normal bar', () => {
  const notice = { at, update: true };
  assert.equal(calmState({ notice, since: at + 35_000, now: at + 40_000 }), 'update', 'drains ~30 s, then goes away');
  assert.equal(calmState({ notice, since: at + 35_000, now: at + 35_000 + CALM_MS - 1 }), 'update');
  assert.equal(calmState({ notice, since: at + 35_000, now: at + 35_000 + CALM_MS }), null, 'down much longer: the real error');
  assert.equal(calmState({ notice: { at, update: false }, since: at + 5_000, now: at + 9_000 }), 'restart', 'a plain restart');
});

test('calmState: an old notice, or one after the outage began, says nothing', () => {
  assert.equal(calmState({ notice: { at, update: true }, since: at + NOTICE_MS + 1, now: at + NOTICE_MS + 5_000 }), null);
  assert.equal(calmState({ notice: { at, update: true }, since: at - 60_000, now: at + 1_000 }), null);
  assert.equal(calmState({ notice: null, since: at, now: at + 5_000 }), null);
});

test('calmState: a proxy 502/503/504 reads as a restart; other answers and no network do not', () => {
  for (const status of [502, 503, 504]) assert.equal(calmState({ notice: null, since: at, now: at + 5_000, status }), 'restart', String(status));
  for (const status of [500, 404, 200]) assert.equal(calmState({ notice: null, since: at, now: at + 5_000, status }), null, String(status));
  assert.equal(calmState({ notice: null, since: at, now: at + CALM_MS, status: 502 }), null, 'too long for a restart');
  assert.equal(calmState({ notice: { at, update: true }, since: at + 1_000, now: at + 5_000, offline: true }), null, 'this device is offline');
});

test('gatewayDown: only a proxy answer, never the service’s own JSON error', () => {
  assert.equal(gatewayDown(502), true);
  assert.equal(gatewayDown(503, {}), true);
  assert.equal(gatewayDown(504, '<html>'), true);
  assert.equal(gatewayDown(503, { error: 'Speech to text is not set up on this Dreamshift.' }), false);
  assert.equal(gatewayDown(500), false);
  assert.equal(gatewayDown(404), false);
});

test('noteRestart keeps the last notice', () => {
  noteRestart({ update: true }, at);
  assert.deepEqual(lastRestart(), { at, update: true });
  noteRestart({ update: 'yes' }, at + 1);
  assert.deepEqual(lastRestart(), { at: at + 1, update: false });
});
