// The admins' notice about the automatic switch to the Dreamshift network (meshswitch.ts, scripts/server/mesh-auto.sh).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { meshSwitchFor, readMeshSwitch } from './meshswitch.ts';
import { allowed } from './mobile.ts';

test('a failure shows while the server has no network, with a known reason', () => {
  assert.deepEqual(meshSwitchFor({ ok: false, at: 5, reason: 'port443' }, false, 0), { state: 'failed', reason: 'port443', at: 5 });
  assert.deepEqual(meshSwitchFor({ ok: false, at: 5, reason: 'something new' }, false, 0), { state: 'failed', reason: 'failed', at: 5 });
  assert.equal(meshSwitchFor({ ok: false, at: 5, reason: 'noip' }, true, 0), null, 'set up by hand since: no notice');
});

test('a success shows once the network is on, until the person closed that switch', () => {
  assert.deepEqual(meshSwitchFor({ ok: true, at: 9 }, true, 0), { state: 'switched', at: 9 });
  assert.equal(meshSwitchFor({ ok: true, at: 9 }, true, 9), null);
  assert.equal(meshSwitchFor({ ok: true, at: 9 }, false, 0), null, 'the service has not picked the network up yet');
  assert.equal(meshSwitchFor(null, false, 0), null);
});

test('reads the file mesh-auto.sh writes; anything else is nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-meshswitch-'));
  const file = path.join(dir, 'mesh.json');
  assert.equal(readMeshSwitch(file), null);
  fs.writeFileSync(file, JSON.stringify({ ok: false, at: 7, commit: 'abc', reason: 'firewall', detail: 'x' }));
  assert.deepEqual(readMeshSwitch(file), { ok: false, at: 7, reason: 'firewall' });
  fs.writeFileSync(file, '{"ok":"yes"}');
  assert.equal(readMeshSwitch(file), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the phone may close the notice', () => {
  assert.equal(allowed('POST', ['api', 'mesh', 'switch-seen']), true);
  assert.equal(allowed('GET', ['api', 'mesh', 'switch-seen']), false);
});
