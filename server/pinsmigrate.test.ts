import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A tasks.json with the one-for-all pin older servers saved, set before store.ts loads it.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-pinsmigrate-'));
process.env.TASKDESK_DATA = dir;
const task = (id: string, extra: object) => ({ id, title: id, prompt: 'p', cwd: '/tmp', model: 'm', status: 'input', busy: false, pending: null, sessionId: null, autoTurns: 0, costUsd: 0, createdAt: 1, updatedAt: 1, queue: [], lastMode: 'continue', ...extra });
fs.writeFileSync(
  path.join(dir, 'tasks.json'),
  JSON.stringify([
    task('solo', { pinned: 5 }),
    task('ann1', { owner: 'ann', pinned: 7, pins: { bob: 9 } }),
    task('ann2', { owner: 'ann', pinned: 3, pins: { ann: 8 } }),
    task('unpinned', { pinned: null, pins: { '': 4 } }),
    task('new1', { pins: { '': 2 } }),
  ]),
);

const store = await import('./store.ts');
const { migratePins } = await import('./migrate.ts');
const { pinnedAt } = await import('../web/pins.ts');

test('the one-for-all pin becomes the owner\'s pin once, written at once; a newer own pin stays', () => {
  assert.equal(migratePins(), 4);
  assert.deepEqual(store.getTask('solo')!.pins, { '': 5 });
  assert.deepEqual(store.getTask('ann1')!.pins, { bob: 9, ann: 7 });
  assert.deepEqual(store.getTask('ann2')!.pins, { ann: 8 }, 'the pin Ann set later wins');
  assert.deepEqual(store.getTask('unpinned')!.pins, { '': 4 });
  assert.deepEqual(store.getTask('new1')!.pins, { '': 2 });
  assert.equal(pinnedAt(store.getTask('ann1')!, 'ann'), 7, 'Ann still sees her pin');
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8')) as Record<string, unknown>[];
  assert.ok(disk.every((t) => !('pinned' in t)));
  assert.deepEqual(disk.find((t) => t.id === 'ann1')!.pins, { bob: 9, ann: 7 });
  // A second start finds nothing left to move.
  assert.equal(migratePins(), 0);
});
