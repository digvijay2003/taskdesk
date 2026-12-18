// The Mac's end of the channel when the desktop app restarts on another proxy port (#919): on the Dreamshift network the
// server's address is the app's proxy, http://127.0.0.1:<port> from server.json. After the app moved to a new port,
// the channel must reconnect to the new one by itself, without a restart of the service.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-macmove-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data, { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
delete process.env.TASKDESK_MAC_CHANNEL_URL;
delete process.env.TASKDESK_MAC_CHANNEL;

const agent = await import('./macagent.ts');

const appDir = path.join(dir, 'Library/Application Support/Taskdesk');
fs.mkdirSync(appDir, { recursive: true });
const saveProxy = (port: number) => fs.writeFileSync(path.join(appDir, 'server.json'), JSON.stringify({ url: 'https://example.com', mesh: { port } }));

// Two "proxies" of the app on this computer, each counting the channel's connection attempts.
const proxy = async () => {
  const p = { upgrades: 0, port: 0, server: http.createServer((_q, r) => r.end()) };
  p.server.on('upgrade', (_req, socket) => {
    p.upgrades++;
    socket.destroy();
  });
  await new Promise<void>((r) => p.server.listen(0, '127.0.0.1', r));
  p.port = (p.server.address() as AddressInfo).port;
  return p;
};
const first = await proxy();
const second = await proxy();

after(() => {
  agent.stopMacAgent();
  first.server.close();
  second.server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a reconnect reads the saved address again: the app restarted on another proxy port', async () => {
  saveProxy(first.port);
  agent.startMacAgent();
  assert.equal(agent.macAgentStatus().server, `http://127.0.0.1:${first.port}`);
  await until('the channel tries the first port', () => first.upgrades > 0);

  // The app restarts and saves a new port; the old helper's port stays (it refuses the channel here).
  saveProxy(second.port);
  await until('the channel moves to the new port by itself', () => second.upgrades > 0);
  assert.equal(agent.macAgentStatus().server, `http://127.0.0.1:${second.port}`);
  const left = first.upgrades;
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(first.upgrades, left, 'no more tries on the old port');
});

test('reconnectTarget: the saved address wins, the last one stays when none is saved', () => {
  assert.equal(agent.reconnectTarget('http://127.0.0.1:4100', 'http://127.0.0.1:4200'), 'http://127.0.0.1:4200');
  assert.equal(agent.reconnectTarget('http://127.0.0.1:4100', 'http://127.0.0.1:4100'), 'http://127.0.0.1:4100');
  assert.equal(agent.reconnectTarget('https://example.com', null), 'https://example.com');
});

test('maxRetry: the app proxy on this computer is tried again within 10 s, a server out there once a minute', () => {
  assert.equal(agent.maxRetry('http://127.0.0.1:4100'), 10_000);
  assert.equal(agent.maxRetry('https://example.com'), 60_000);
  assert.equal(agent.maxRetry('https://127.0.0.1.example.com'), 60_000);
});
