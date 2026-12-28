// One channel for the server and every paired computer: which connected computers get moved over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chfollow-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { offChannel, followChannel } = await import('./channelfollow.ts');

test('only computers on another channel that can switch from here are moved', () => {
  const list = [
    { person: 'alice', macId: 'a', channel: 'edge' as const, caps: ['update-channel'] },
    { person: 'alice', macId: 'b', channel: 'beta' as const, caps: ['update-channel'] },
    { person: 'bob', macId: 'c', channel: 'stable' as const, caps: [] },
    { person: 'bob', macId: 'd', caps: ['update-channel'] },
  ];
  assert.deepEqual(offChannel('edge', list).map((c) => c.macId), ['b']);
  // A computer that says no channel follows the trunk, like edge.
  assert.deepEqual(offChannel('beta', list).map((c) => c.macId), ['a', 'd']);
});

test('nothing to follow without a server channel', () => {
  assert.equal(followChannel(undefined), 0);
  assert.equal(followChannel('edge'), 0); // no computer connected
});
