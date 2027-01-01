// A computer's update channel: the owner's own click, never an agent's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-updatechannel-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_MOBILE = '0';
process.env.HOME = dir;
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
delete process.env.TASKDESK_MODE;
fs.writeFileSync(path.join(data, 'update-channel'), 'stable\n');

const { callApi } = await import('./tools.ts');
const su = await import('./serverupdate.ts');

test('an agent cannot change the computer update channel; the owner can', async () => {
  const agent = { person: null, actor: { kind: 'system' as const }, via: 'task-1234' };
  assert.equal((await callApi(agent, 'POST', '/api/update-channel', { channel: 'edge' })).status, 403);
  assert.equal(su.computerChannel(), 'stable');
  const owner = { person: null, actor: { kind: 'system' as const } };
  assert.equal((await callApi(owner, 'POST', '/api/update-channel', { channel: 'beta' })).status, 200);
  assert.equal(su.computerChannel(), 'beta');
});

test('a phone build that sends no device id gets one row per platform; its newer build with an id replaces it', async () => {
  process.env.TASKDESK_VERSION_CHECK = 'off';
  const { seenDevices } = await import('./devices.ts');
  const owner = { person: null, actor: { kind: 'system' as const } };
  assert.equal((await callApi(owner, 'GET', '/api/track?platform=ios&build=150&version=0.5.0')).status, 200);
  assert.deepEqual(seenDevices(null).filter((d) => d.kind === 'iphone').map((d) => [d.id, d.name, d.build]), [['ios', 'iPhone', 150]]);
  assert.equal((await callApi(owner, 'GET', '/api/track?platform=ios&build=160&device=iphone-a1&name=Ann%E2%80%99s%20iPhone')).status, 200);
  assert.deepEqual(seenDevices(null).filter((d) => d.kind === 'iphone').map((d) => [d.id, d.name, d.build]), [['iphone-a1', 'Ann’s iPhone', 160]]);
});
