import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerEngineServers, dropEngineServers, handleEngineMcp } from './enginemcp.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-list-cache-'));
process.env.TASKDESK_DATA = dir;
process.env.HOME = dir;
const init = { capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1' } };
const lists = { 'tools/list': { tools: [{ name: 'old' }] } };
fs.writeFileSync(path.join(dir, 'mcp-cache.json'), JSON.stringify({
  expired: { at: Date.now() - 25 * 3600_000, init, lists },
  fresh: { at: Date.now(), init, lists },
  incomplete: { at: Date.now(), init },
}));
const { proxyServer, closeProxies } = await import('./mcpproxy.ts');
after(() => {
  closeProxies();
  fs.rmSync(dir, { recursive: true, force: true });
});

// A local stdio connector with a different catalog from the saved one.
const server = `
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    const result = method === 'initialize'
      ? { protocolVersion: params.protocolVersion, ...${JSON.stringify(init)} }
      : { tools: [{ name: 'current' }] };
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
`;

async function list(key: string) {
  const connector = proxyServer(key, { command: process.execPath, args: ['-e', server] }, dir, { cacheKey: key });
  registerEngineServers(key, { demo: connector });
  try {
    const ask = (method: string) => handleEngineMcp(key, 'demo', { id: 1, method });
    const start = await ask('initialize');
    assert.ok(start?.result, start?.error?.message);
    const reply = await ask('tools/list');
    assert.ok(reply?.result, reply?.error?.message);
    return reply.result;
  } finally {
    dropEngineServers(key);
  }
}

test('initializing a connector never renews an expired tool list', async () => {
  assert.deepEqual(await list('expired'), { tools: [{ name: 'current' }] });
});

test('a fresh tool list still serves a new session from cache', async () => {
  assert.deepEqual(await list('fresh'), lists['tools/list']);
});

test('a cache entry missing its lists recovers through the connector', async () => {
  assert.deepEqual(await list('incomplete'), { tools: [{ name: 'current' }] });
});
