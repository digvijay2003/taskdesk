// A remote connector that forgot the shared connection's session (restart, expiry) answers 404: the proxy starts a
// new session and sends the call again, also for a call that was already waiting on the old connection.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-lost-session-'));
process.env.TASKDESK_DATA = dir;
process.env.HOME = dir;
const { proxyServer, closeProxies } = await import('./mcpproxy.ts');

let sessions = 0;
let held: (() => void) | null = null; // the 404 of the call "late", kept until the new session is there
const remote = http.createServer((req, res) => {
  if (req.method !== 'POST') return void res.writeHead(405).end();
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const m = JSON.parse(body);
    const reply = (result: unknown, headers: Record<string, string> = {}) =>
      res.writeHead(200, { 'content-type': 'application/json', ...headers }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
    if (m.method === 'initialize') {
      const id = `s${++sessions}`;
      reply({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'demo', version: '1' } }, { 'mcp-session-id': id });
      held?.();
      held = null;
      return;
    }
    if (req.headers['mcp-session-id'] !== `s${sessions}`) {
      const gone = () => void res.writeHead(404).end('Session not found');
      return m.params?.name === 'late' ? void (held = gone) : gone();
    }
    if (m.id === undefined) return void res.writeHead(202).end();
    reply({ content: [{ type: 'text', text: 'done' }] });
  });
});

after(() => {
  closeProxies();
  remote.closeAllConnections();
  remote.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('calls after the connector dropped its session run on one new session', async () => {
  await new Promise<void>((r) => remote.listen(0, '127.0.0.1', r));
  const { port } = remote.address() as { port: number };
  // An Authorization header of its own: without one the proxy would look up this computer's saved login.
  const cfg = { type: 'http', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: 'Bearer test' } };
  const inst = (proxyServer('lost', cfg as never) as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const got: { id: number; result?: unknown; error?: { message: string } }[] = [];
  const t = { start: async () => {}, send: async (m: never) => void got.push(m), close: async () => {}, onmessage: undefined as ((m: unknown) => void) | undefined };
  await inst.connect(t);
  const call = (id: number, name: string) => t.onmessage!({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } });
  const answered = (n: number) => until(`${n} answers`, () => got.length >= n, 10_000, { detail: () => JSON.stringify(got) });

  call(1, 'x');
  await answered(1);
  sessions++; // the connector restarted: s1 is gone
  call(2, 'late');
  await until('the late call reached the connector', () => held, 10_000);
  call(3, 'x');
  await answered(3);
  assert.deepEqual(got.filter((m) => !m.result), []);
  assert.equal(sessions, 3, 'one new session, shared by both calls');
});
