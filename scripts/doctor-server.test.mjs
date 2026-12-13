// scripts/doctor-server.sh: a server on the Taskdesk network (docs/mesh.md) is checked on its own node, and a missing
// Tailscale is no warning there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const file = new URL('./doctor-server.sh', import.meta.url);
const sh = fs.readFileSync(file, 'utf8');

test('doctor-server.sh: valid bash, checks the Taskdesk network, Tailscale optional with it', () => {
  execFileSync('bash', ['-n', file.pathname]);
  const mesh = sh.indexOf('echo "Taskdesk network"');
  const ts = sh.indexOf('echo "Tailscale"');
  assert.ok(mesh > 0 && mesh < ts, 'the Taskdesk network section comes before Tailscale');
  for (const k of ['taskdesk-headscale', 'taskdesk-mesh', '/run/taskdesk-mesh/tailscaled.sock', '.TCP["22"].TCPForward']) assert.ok(sh.includes(k), k);
  // With the Taskdesk network and no Tailscale up: a pass, never "Tailscale is not installed/up".
  const tsPart = sh.slice(ts, ts + 400);
  assert.match(tsPart, /if \[ -n "\$MESH_CONTROL" \] && ! \{ have tailscale && tailscale ip -4/);
  assert.ok(tsPart.indexOf('not used: devices reach this server over the Taskdesk network') < tsPart.indexOf('Tailscale is not installed'));
});

test('doctor-server.sh: a server Taskdesk still reaches over Tailscale is told to move (TAS-298, the release before it goes)', () => {
  const ts = sh.indexOf('echo "Tailscale"');
  const part = sh.slice(ts, sh.indexOf('echo "Sockets"'));
  assert.match(part, /Taskdesk stops supporting Tailscale with the next release/);
  assert.ok(part.includes('grep -qE "unix:.*taskdesk|127\\.0\\.0\\.1:$PORT"'), 'it looks for serve forwarding to Taskdesk');
});
