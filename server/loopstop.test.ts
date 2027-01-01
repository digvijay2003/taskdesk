// Dreamshift's own loop asks every connector of the chat for its tools before it asks the model. Stop must end the turn
// also while a connector does not answer that.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loopstop-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = process.env.USERPROFILE = dir; // the connectors of this home (Windows reads USERPROFILE)
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const body = (q: http.IncomingMessage) =>
  new Promise<string>((r) => {
    let b = '';
    q.on('data', (d) => (b += d));
    q.on('end', () => r(b));
  });
const listen = (s: http.Server) => new Promise<string>((r) => s.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

/** The connector: it never answers `tools/list`. */
let listed = 0;
const connector = http.createServer(async (q, res) => {
  if (q.method !== 'POST') return void res.writeHead(405).end();
  const m = JSON.parse(await body(q)) as { id?: number; method: string; params: { protocolVersion: string } };
  const answer = (result: object) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  if (m.method === 'initialize') return void answer({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'crm', version: '1' } });
  if (m.method !== 'tools/list') return void res.writeHead(202).end();
  listed++;
});
/** How often the model was asked for a turn (with tools). */
let asked = 0;
const model = http.createServer(async (q, res) => {
  if ((JSON.parse((await body(q)) || '{}') as { tools?: unknown[] }).tools) asked++;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
});
fs.writeFileSync(path.join(dir, '.claude.json'), JSON.stringify({ mcpServers: { crm: { type: 'http', url: `${await listen(connector)}/mcp`, headers: { Authorization: 'Bearer test' } } } }));

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { isRunning, send, stop } = await import('./runner.ts');
const { closeProxies } = await import('./mcpproxy.ts');
const p = providers.addProvider({ kind: 'lmstudio', name: 'Loop', baseUrl: await listen(model), models: ['mock'] });

after(() => {
  closeProxies();
  for (const s of [connector, model]) {
    s.closeAllConnections();
    s.close();
  }
});

test("Stop ends a turn that waits for a connector's tool list", async () => {
  const { id } = store.createTask({ prompt: 'hello', cwd: dir, model: 'mock', provider: p.id });
  const ended = () => !isRunning(id) && !store.getTask(id)!.busy;
  void send(id, 'hello', 'wait', 'person');
  await until('the connector is asked for its tools', () => listed > 0, 20_000);
  stop(id);
  await until('the turn ends', ended, 5_000);
  assert.equal(asked, 0, 'the model is not asked after Stop');
});
