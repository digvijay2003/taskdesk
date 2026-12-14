import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { privateMacServers, privateMode, privateServers, reachesServer, refusePrivatePath } from './private.ts';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-private-home-'));
const withServer = fs.mkdtempSync(path.join(os.tmpdir(), 'td-private-srv-'));
fs.mkdirSync(path.join(withServer, 'Library/Application Support/Taskdesk'), { recursive: true });
fs.writeFileSync(path.join(withServer, 'Library/Application Support/Taskdesk/server.json'), JSON.stringify({ url: 'https://myserver.tailxxxx.ts.net' }));
test.after(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(withServer, { recursive: true, force: true });
});

test('private mode: only on a Mac that has a server set up', () => {
  assert.equal(privateMode({}, home, false), false, 'a Mac without a server behaves as before');
  assert.equal(privateMode({}, withServer, false), true);
  assert.equal(privateMode({}, withServer, true), false, 'never on the server itself');
  assert.equal(privateMode({ TASKDESK_PRIVATE: '0' }, withServer, false), false);
  assert.equal(privateMode({ TASKDESK_PRIVATE: '1' }, home, false), true);
  assert.equal(privateMode({ TASKDESK_MAC_CHANNEL_URL: 'https://x.example' }, home, false), true);
});

test('connectors that reach the server are left out', () => {
  const host = 'myserver.tailxxxx.ts.net';
  assert.equal(reachesServer({ type: 'http', url: 'http://myserver.tailxxxx.ts.net:7391/u/alice/mcp/linear', headersHelper: 'taskdesk headers linear' }, host), true);
  assert.equal(reachesServer({ type: 'http', url: 'http://100.64.0.12:7391/u/alice/mcp/slack' }, host), true, 'a Tailscale address');
  assert.equal(reachesServer({ type: 'http', url: 'https://other.example/mcp', headersHelper: '/Users/x/.taskdesk/app/kit/bin/taskdesk headers notion' }, host), true, 'the gateway key');
  assert.equal(reachesServer({ type: 'stdio', command: 'taskdesk', args: ['gateway', 'connect', 'x'] }, host), true);
  assert.equal(reachesServer({ type: 'http', url: 'https://mcp.example.com/mcp' }, host), false, 'a service of its own');
  assert.equal(reachesServer({ command: 'npx', args: ['chrome-devtools-mcp@latest'] }, host), false, 'runs on this Mac');
  assert.equal(reachesServer({ type: 'http', url: 'not a url' }, host), true);
  const { kept, dropped } = privateServers({ linear: { type: 'http', url: 'http://myserver.tailxxxx.ts.net:7391/u/j/mcp/linear' }, 'chrome-devtools': { command: 'npx' } }, host);
  assert.deepEqual(Object.keys(kept), ['chrome-devtools']);
  assert.deepEqual(dropped, ['linear']);
});

test('the server may not read or write the private data', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-private-data-'));
  const linkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-private-link-'));
  try {
    fs.mkdirSync(path.join(data, 'events'));
    fs.writeFileSync(path.join(data, 'events', 'a.jsonl'), '');
    assert.ok(refusePrivatePath(path.join(data, 'events', 'a.jsonl'), data));
    assert.ok(refusePrivatePath(path.join(data, 'tasks.json'), data));
    assert.ok(refusePrivatePath(path.join(data, 'private-memory', 'new.md'), data));
    assert.ok(refusePrivatePath(path.join(data, 'private-memory', 'nested', 'deep.md'), data));
    // A symlink to the data folder or a private subfolder must not bypass the check for new nested files.
    const dataLink = path.join(linkDir, 'alias');
    fs.symlinkSync(data, dataLink);
    assert.ok(refusePrivatePath(path.join(dataLink, 'private-memory', 'sub', 'new.md'), data));
    if (process.platform === 'darwin' || process.platform === 'win32') {
      assert.ok(refusePrivatePath(path.join(data, 'TASKS.JSON'), data));
      assert.ok(refusePrivatePath(path.join(data, 'Private-Memory', 'new.md'), data));
    }
    assert.equal(refusePrivatePath(path.join(data, 'dictation.log'), data), null);
    assert.equal(refusePrivatePath(path.join(home, 'notes.txt'), data), null);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
    fs.rmSync(linkDir, { recursive: true, force: true });
  }
});

test('private sessions get the connectors that drive this Mac', () => {
  const none = privateMacServers({}, () => false);
  assert.deepEqual(Object.keys(none), ['chrome-devtools'], 'Chrome DevTools always; Cua Driver only when installed');
  const both = privateMacServers({}, (p) => p === '/opt/homebrew/bin/cua-driver');
  assert.equal((both['cua-driver'] as { command: string }).command, '/opt/homebrew/bin/cua-driver');
  assert.deepEqual(Object.keys(privateMacServers({ 'chrome-devtools': {}, 'cua-driver': {} }, () => true)), [], 'the person’s own stay');
});

test('a server on the Taskdesk network: the Mac app\'s proxy is the server, its secret goes on the channel', async () => {
  const { channelServer, meshChromePort, meshHeaders, serverHost } = await import('./private.ts');
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'td-private-mesh-'));
  const dir = path.join(h, 'Library/Application Support/Taskdesk');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'server.json'), JSON.stringify({ url: 'http://127.0.0.1:31234', mesh: { control: 'https://mesh.example.com', target: 'taskdesk.mesh.internal:80', port: 31234 } }));
  try {
    assert.equal(channelServer({}, h), 'http://127.0.0.1:31234');
    assert.equal(privateMode({}, h, false), true);
    assert.equal(serverHost({}, h), '127.0.0.1:31234');
    assert.equal(reachesServer({ type: 'http', url: 'http://127.0.0.1:31234/mcp' }, '127.0.0.1:31234'), true);
    assert.equal(reachesServer({ type: 'http', url: 'http://127.0.0.1:8931/mcp' }, '127.0.0.1:31234'), false, 'another connector on this Mac');
    assert.deepEqual(meshHeaders('http://127.0.0.1:31234', h), {}, 'the app is not running');
    const secret = 'ab'.repeat(32);
    fs.writeFileSync(path.join(dir, 'mesh-live.json'), JSON.stringify({ url: 'http://127.0.0.1:31234', secret }));
    assert.deepEqual(meshHeaders('http://127.0.0.1:31234', h), { 'X-Taskdesk-Net': secret });
    assert.deepEqual(meshHeaders('https://myserver.tailxxxx.ts.net', h), {}, 'only for the proxy');
    // The Chrome relay's port goes on the channel too (the phone app's connect code for this Chrome).
    assert.equal(meshChromePort('http://127.0.0.1:31234', h), 0, 'no relay yet');
    fs.writeFileSync(path.join(dir, 'mesh-live.json'), JSON.stringify({ url: 'http://127.0.0.1:31234', secret, chromePort: 41000 }));
    assert.equal(meshChromePort('http://127.0.0.1:31234', h), 41000);
    assert.equal(meshChromePort('https://myserver.tailxxxx.ts.net', h), 0, 'only for the proxy');
    fs.writeFileSync(path.join(dir, 'mesh-live.json'), JSON.stringify({ url: 'http://127.0.0.1:31234', secret, chromePort: 80 }));
    assert.equal(meshChromePort('http://127.0.0.1:31234', h), 0, 'a low port is no relay');
  } finally {
    fs.rmSync(h, { recursive: true, force: true });
  }
});
