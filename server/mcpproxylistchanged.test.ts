// mcpproxy.ts: a connector that says its tool list changed (notifications/tools/list_changed; a person's local
// connector sends it through the gateway's GET stream) drops the cached list, and every session attached hears it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-list-changed-'));
process.env.TASKDESK_DATA = dir;
process.env.HOME = dir;
const init = { capabilities: { tools: { listChanged: true } }, serverInfo: { name: 'grow', version: '1' } };
fs.writeFileSync(path.join(dir, 'mcp-cache.json'), JSON.stringify({ lc: { at: Date.now(), init, lists: { 'tools/list': { tools: [{ name: 'old' }] } } } }));
const { proxyServer, closeProxies } = await import('./mcpproxy.ts');
after(() => {
  closeProxies();
  fs.rmSync(dir, { recursive: true, force: true });
});

// A local connector whose list grows on every call, and says so.
const server = `
  const tools = [{ name: 'grow', inputSchema: { type: 'object' } }];
  const out = (m) => console.log(JSON.stringify(m));
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    if (method === 'initialize') return out({ jsonrpc: '2.0', id, result: { protocolVersion: params.protocolVersion, ...${JSON.stringify(init)} } });
    if (method === 'tools/list') return out({ jsonrpc: '2.0', id, result: { tools } });
    tools.push({ name: 'extra' + tools.length, inputSchema: { type: 'object' } });
    out({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    out({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'grew' }] } });
  });
`;

type Msg = { id?: number; method?: string; result?: { tools?: { name: string }[] } };
function session() {
  const inst = (proxyServer('lc', { command: process.execPath, args: ['-e', server] } as never, dir, { cacheKey: 'lc' }) as unknown as { instance: { connect(t: unknown): Promise<void>; close(): Promise<void> } }).instance;
  const got: Msg[] = [];
  const t: { start(): Promise<void>; send(m: Msg): Promise<void>; close(): Promise<void>; onmessage?: (m: unknown) => void } = {
    start: async () => {},
    send: async (m) => void got.push(m),
    close: async () => {},
  };
  return { inst, t, got };
}

test('list_changed drops the cached tool list and reaches every attached session', async () => {
  const a = session();
  const b = session();
  await a.inst.connect(a.t);
  await b.inst.connect(b.t);
  const ask = async (s: ReturnType<typeof session>, id: number, method: string, params?: unknown) => {
    s.t.onmessage!({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
    await until(`answer ${id}`, () => s.got.find((m) => m.id === id));
    return s.got.find((m) => m.id === id)!;
  };
  assert.deepEqual((await ask(a, 1, 'tools/list')).result?.tools?.map((t) => t.name), ['old'], 'a fresh cached list is served at first');
  await ask(a, 2, 'tools/call', { name: 'grow', arguments: {} });
  for (const s of [a, b]) await until('the session hears list_changed', () => s.got.some((m) => m.method === 'notifications/tools/list_changed'));
  assert.deepEqual((await ask(b, 3, 'tools/list')).result?.tools?.map((t) => t.name), ['grow', 'extra1'], 'the next list asks the connector');
  // A session that closed hears nothing more.
  await b.inst.close();
  await ask(a, 4, 'tools/call', { name: 'grow', arguments: {} });
  await until('the open session hears the second change', () => a.got.filter((m) => m.method === 'notifications/tools/list_changed').length === 2);
  assert.equal(b.got.filter((m) => m.method === 'notifications/tools/list_changed').length, 1);
});
