// The new-device alert (meshwatch.ts): a device that joins is told once; the first look only records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alertText, checkNewDevices, newNodes, type Node } from './meshwatch.ts';

test('newNodes: only ids a known person did not have; a person seen the first time is recorded quietly', () => {
  const nodes: Node[] = [
    { id: '1', name: 'Phone', person: 'alice' },
    { id: '2', name: 'PC', person: 'alice' },
    { id: '3', name: 'Laptop', person: 'bob' },
  ];
  const r = newNodes({ alice: ['1'] }, nodes);
  assert.deepEqual(r.fresh.map((n) => n.id), ['2']);
  assert.deepEqual(r.next, { alice: ['1', '2'], bob: ['3'] });
});

test('checkNewDevices: first run records, a later join is told once to its person, a removed one is forgotten', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'meshwatch-')), 'mesh-seen.json');
  let nodes: Node[] = [{ id: '1', name: 'Phone', person: null }];
  const told: { person: string | null; body: string }[] = [];
  const sent: Record<string, unknown>[] = [];
  const d = { nodes: async () => nodes, file, notify: async (person: string | null, _t: string, body: string) => void told.push({ person, body }), broadcast: (m: Record<string, unknown>) => void sent.push(m) };
  assert.deepEqual(await checkNewDevices(d), []);
  nodes = [...nodes, { id: '7', name: 'Work PC', person: null }];
  assert.deepEqual((await checkNewDevices(d)).map((n) => n.id), ['7']);
  assert.deepEqual(told, [{ person: null, body: alertText('Work PC').body }]);
  assert.equal(sent[0].type, 'device-joined');
  assert.equal('person' in sent[0], false);
  assert.deepEqual(await checkNewDevices(d), []);
  nodes = [{ id: '1', name: 'Phone', person: null }];
  await checkNewDevices(d);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { '': ['1'] });
  // All devices removed: the person stays known, so the next join is told.
  nodes = [];
  await checkNewDevices(d);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { '': [] });
  nodes = [{ id: '9', name: 'Other PC', person: null }];
  assert.deepEqual((await checkNewDevices(d)).map((n) => n.id), ['9']);
  // Headscale failing: nothing told, nothing changed.
  const before = fs.readFileSync(file, 'utf8');
  assert.deepEqual(await checkNewDevices({ ...d, nodes: async () => null }), []);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a person gets the alert with their own id (multiplayer), so only their app shows it', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'meshwatch-')), 'seen.json');
  fs.writeFileSync(file, JSON.stringify({ alice: ['1'] }));
  const sent: Record<string, unknown>[] = [];
  await checkNewDevices({ nodes: async () => [{ id: '1', name: 'a', person: 'alice' }, { id: '2', name: '', person: 'alice' }], file, notify: async () => {}, broadcast: (m) => void sent.push(m) });
  assert.equal(sent[0].person, 'alice');
  assert.match(String(sent[0].notice), /^A new device joined/);
});
