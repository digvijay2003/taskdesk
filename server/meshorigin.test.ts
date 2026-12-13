import assert from 'node:assert/strict';
import { test } from 'node:test';
import { originAllowed } from './routes/router.ts';

// The desktop app on the Taskdesk network: its helper sends the page's Origin as http://<the server's network name>.
// Without that the page's WebSocket was refused and the app stayed "offline · view only".
test('the network name over http is a page of this service', () => {
  const hosts = ['taskdesk.tailxxxx.ts.net', 'taskdesk.mesh.internal'];
  assert.equal(originAllowed('http://taskdesk.mesh.internal', hosts, 'taskdesk.mesh.internal'), true);
  assert.equal(originAllowed('http://TASKDESK.mesh.internal:80', hosts, 'taskdesk.mesh.internal'), true);
  // Only that name, only without another port, and not without a network.
  assert.equal(originAllowed('http://taskdesk.mesh.internal:8080', hosts, 'taskdesk.mesh.internal'), false);
  assert.equal(originAllowed('http://taskdesk.tailxxxx.ts.net', hosts, 'taskdesk.mesh.internal'), false);
  assert.equal(originAllowed('http://evil.example', hosts, 'taskdesk.mesh.internal'), false);
  assert.equal(originAllowed('http://taskdesk.mesh.internal', hosts, null), false);
});

test('the other rules stay', () => {
  const hosts = ['taskdesk.tailxxxx.ts.net'];
  assert.equal(originAllowed('https://taskdesk.tailxxxx.ts.net', hosts, null), true);
  assert.equal(originAllowed('http://127.0.0.1:5270', hosts, null), true);
  assert.equal(originAllowed('http://taskdesk.localhost:5270', hosts, null), true);
  assert.equal(originAllowed('https://evil.example', hosts, null), false);
  // Per-share origins must never be accepted as Taskdesk's own Origin (prevents cross-origin /ws takeover).
  assert.equal(originAllowed('http://0123456789abcdef.share.localhost:5270', hosts, null), false);
  assert.equal(originAllowed('http://0123456789abcdef.share.taskdesk.mesh.internal', hosts, 'taskdesk.mesh.internal'), false);
});
