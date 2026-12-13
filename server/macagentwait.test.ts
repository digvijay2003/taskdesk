// The Mac's end of the channel when the local service starts before the app knows a server (first setup: the
// service runs, then the person joins a server in the app). It must look again and connect once one is saved,
// without a restart of the service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macwait-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
delete process.env.TASKDESK_MAC_CHANNEL_URL;
delete process.env.TASKDESK_MAC_CHANNEL;

const agent = await import('./macagent.ts');

// A server end that only counts the channel's connection attempts.
const sock = path.join(dir, 'serve.sock');
let upgrades = 0;
let rejectNextUpgrade = false;
const server = http.createServer((_q, r) => r.end());
server.on('upgrade', (_req, socket) => {
  upgrades++;
  if (rejectNextUpgrade) {
    rejectNextUpgrade = false;
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    return;
  }
  socket.destroy();
});
await new Promise<void>((r) => server.listen(sock, r));

after(() => {
  agent.stopMacAgent();
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a service that started without a server connects once the app saved one, without a restart', async () => {
  agent._setServerWait(50);
  agent.startMacAgent();
  assert.equal(agent.macAgentStatus().server, null);
  assert.equal(agent.macAgentStatus().state, 'off');
  // Still nothing a few rounds later: it keeps looking quietly.
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(agent.macAgentStatus().state, 'off');
  assert.equal(upgrades, 0);

  // The app saves (joins) a server.
  process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;
  await until('the channel connects to the new server', () => upgrades > 0);
  assert.equal(agent.macAgentStatus().server, `ws+unix://${sock}:`);
});

test('stopMacAgent ends the wait for a server', async () => {
  agent.stopMacAgent();
  delete process.env.TASKDESK_MAC_CHANNEL_URL;
  agent._setServerWait(30);
  agent.startMacAgent();
  agent.stopMacAgent();
  const before = upgrades;
  process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(upgrades, before);
  assert.equal(agent.macAgentStatus().state, 'off');
});

test('the channel switched off on purpose does not keep looking', async () => {
  delete process.env.TASKDESK_MAC_CHANNEL_URL;
  process.env.TASKDESK_MAC_CHANNEL = 'off';
  agent._setServerWait(30);
  agent.startMacAgent();
  const before = upgrades;
  delete process.env.TASKDESK_MAC_CHANNEL;
  process.env.TASKDESK_MAC_CHANNEL_URL = `ws+unix://${sock}:`;
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(upgrades, before);
  agent.stopMacAgent();
});

test('an HTTP rejection during the handshake ends the attempt and retries', async () => {
  const before = upgrades;
  rejectNextUpgrade = true;
  try {
    agent.startMacAgent();
    await until('the rejected handshake goes offline', () => agent.macAgentStatus().state === 'offline');
    assert.equal(agent.macAgentStatus().error, 'The server refused the channel (HTTP 403).');
    await until('the channel retries after the rejection', () => upgrades >= before + 2);
  } finally {
    rejectNextUpgrade = false;
    agent.stopMacAgent();
  }
});
