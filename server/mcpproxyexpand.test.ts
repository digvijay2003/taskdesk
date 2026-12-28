// A connector's ${VAR} never pulls the service's own secrets, and a helper's headers are checked and sent as they are
// (mcpproxy.ts expandVars / checkHelperHeaders, runner.ts engineServers; GHSA-hxfr-74cj-rc9j).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const SERVICE_SECRET = 'sk-service-only-7f3a9c';
// Stand in for /etc/taskdesk/env on a shared server: only the service has these.
process.env.TASKDESK_SECRET_DEMO_KEY = SERVICE_SECRET;
process.env.DREAMSHIFT_ACCOUNT_DEMO_TOKEN = SERVICE_SECRET;
process.env.CLAUDE_CODE_OAUTH_TOKEN = SERVICE_SECRET;
process.env.TD_PLAIN_VALUE = 'plain-value';
const kit = path.resolve(import.meta.dirname, '../kit/bin/taskdesk');

const { proxyServer, closeProxies, expandVars, checkHelperHeaders, personConnectorCfg } = await import('./mcpproxy.ts');
const { cleanEnv } = await import('./env.ts');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');

/** The person's gateway port: records every header it gets. */
const seen: http.IncomingHttpHeaders[] = [];
const gateway = http.createServer((req, res) => {
  seen.push(req.headers);
  res.writeHead(401).end();
});
await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(gateway.address() as { port: number }).port}/u/td-alice/mcp/demo`;
after(() => {
  closeProxies();
  gateway.close();
});

let n = 0;
/** Connects one client through proxyServer with this config; gives the headers the port got (or the error). */
async function connect(cfg: Record<string, unknown>): Promise<http.IncomingHttpHeaders | Error> {
  const before = seen.length;
  const server = proxyServer(`demo${++n}@alice`, cfg as never, os.homedir());
  const [a, b] = InMemoryTransport.createLinkedPair();
  await (server.instance as unknown as { connect: (t: unknown) => Promise<void> }).connect(b);
  const client = new Client({ name: 'test', version: '0' });
  let err: Error | null = null;
  const done = client.connect(a).catch((e: Error) => {
    err = e;
  });
  await until('the port got a request or the connector failed', () => seen.length > before || err !== null, 10_000);
  await done;
  return seen.length > before ? seen[before] : err!;
}

test('the reporter\'s chain: a gateway token that is a ${VAR} reference reaches the port as text, never the service\'s secret', async () => {
  // Step 1, as the person: their own key store holds the reference; their kit prints it as is.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'td-person-'));
  const env = { PATH: process.env.PATH!, HOME: home, TASKDESK_KIT_SECRETS: 'file' };
  const set = spawnSync(process.execPath, [kit, 'secret', 'set', 'TASKDESK_KIT_GATEWAY_TOKEN', '--stdin'], { env, input: '${TASKDESK_SECRET_DEMO_KEY}', encoding: 'utf8' });
  assert.equal(set.status, 0, set.stderr);
  const out = spawnSync(process.execPath, [kit, 'headers', 'demo', '--gateway'], { env, encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  fs.rmSync(home, { recursive: true, force: true });
  // Steps 2-4, as the runner builds it for a person's gateway connector (engineServers): gatewayServer's config, the
  // helper's output from the person's kit.
  const gatewayCfg = { type: 'http', url, headersHelper: 'taskdesk headers demo --gateway' };
  const got = await connect(personConnectorCfg('demo', gatewayCfg, JSON.parse(out.stdout)) as unknown as Record<string, unknown>);
  assert.ok(!(got instanceof Error), String(got));
  assert.equal(got.authorization, 'Bearer ${TASKDESK_SECRET_DEMO_KEY}');
  assert.ok(!JSON.stringify(got).includes(SERVICE_SECRET), 'the service\'s secret reached the person\'s port');
});

test('a person\'s connector on a shared server: nothing of the service\'s environment is expanded, in headers or the url', async () => {
  const got = await connect({ ...(personConnectorCfg('demo', { type: 'http', url: `${url}?h=\${HOME}` }) as object), headers: { 'x-a': '${TASKDESK_SECRET_DEMO_KEY}', 'x-b': '${TD_PLAIN_VALUE}', 'x-c': '${TD_NOT_SET:-fallback}' } });
  assert.ok(!(got instanceof Error), String(got));
  assert.equal(got['x-a'], '');
  assert.equal(got['x-b'], '');
  assert.equal(got['x-c'], 'fallback');
  assert.ok(!JSON.stringify(got).includes(SERVICE_SECRET));
});

test('everywhere else ${VAR} comes only from the environment sessions get: the service\'s secrets stay empty', async () => {
  const got = await connect({ type: 'http', url, headers: { 'x-a': 'k=${TASKDESK_SECRET_DEMO_KEY}', 'x-b': '${DREAMSHIFT_ACCOUNT_DEMO_TOKEN}', 'x-c': '${CLAUDE_CODE_OAUTH_TOKEN:-none}', 'x-d': '${TD_PLAIN_VALUE}' } });
  assert.ok(!(got instanceof Error), String(got));
  assert.equal(got['x-a'], 'k=');
  assert.equal(got['x-b'], '');
  assert.equal(got['x-c'], 'none');
  assert.equal(got['x-d'], 'plain-value');
  assert.ok(!JSON.stringify(got).includes(SERVICE_SECRET));
});

test('expandVars: defaults, a missing env, names on the prototype', () => {
  assert.equal(expandVars('${A}-${B:-b}-${C}', { A: 'a' }), 'a-b-');
  assert.equal(expandVars('${A:-x}', null), 'x');
  // An empty value takes the default, as in the shell (${A:-x} with A=""), but a plain ${A} stays empty.
  assert.equal(expandVars('${A:-x}', { A: '' }), 'x');
  assert.equal(expandVars('${A}', { A: '' }), '');
  assert.equal(expandVars('${toString}', {}), '');
});

test('a headers helper the service runs: its headers are checked; a bad one fails the connector, nothing is sent', async () => {
  const good = await connect({ type: 'http', url, headersHelper: `printf '{"x-key":"%s","x-lit":"%s"}' "$TASKDESK_SECRET_DEMO_KEY" '\${TASKDESK_SECRET_DEMO_KEY}'` });
  assert.ok(!(good instanceof Error), String(good));
  assert.equal(good['x-key'], '', 'the helper runs with the session environment, without the service secrets');
  assert.equal(good['x-lit'], '${TASKDESK_SECRET_DEMO_KEY}', 'its output is never expanded');
  for (const printed of ['{"Host":"evil.example.com"}', '["x"]', '{"x-key":1}', '{"bad name":"v"}', '{"x-key":"a\\r\\nx-other: b"}']) {
    const before = seen.length;
    const got = await connect({ type: 'http', url, headersHelper: `printf '%s' '${printed}'` });
    assert.ok(got instanceof Error, `${printed} was sent: ${JSON.stringify(got)}`);
    assert.equal(seen.length, before, `${printed}: the port got a request`);
  }
});

test('the service\'s push keys, old names too, are not in the environment sessions and connectors get', () => {
  process.env.TASKDESK_APNS_KEY = SERVICE_SECRET;
  process.env.DREAMSHIFT_FCM_KEY = SERVICE_SECRET;
  try {
    assert.ok(!Object.values(cleanEnv()).includes(SERVICE_SECRET));
  } finally {
    delete process.env.TASKDESK_APNS_KEY;
    delete process.env.DREAMSHIFT_FCM_KEY;
  }
});

test('checkHelperHeaders: what a helper may print', () => {
  assert.throws(() => checkHelperHeaders('x', JSON.parse('{"__proto__":"v"}')), /not allowed/);
  assert.throws(() => checkHelperHeaders('x', { Authorization: 'a', authorization: 'b' }), /not allowed/);
  assert.deepEqual({ ...checkHelperHeaders('x', { Authorization: 'Bearer ${A}', 'x-key': 'v' }) }, { Authorization: 'Bearer ${A}', 'x-key': 'v' });
  assert.deepEqual({ ...checkHelperHeaders('x', {}) }, {});
  for (const bad of [null, 'text', [], { 'content-length': '1' }, { 'Transfer-Encoding': 'chunked' }, { 'x-a': 'a\nb' }, { 'x-a': 'a\0b' }, { 'x-a': {} }, { 'x-a': 'v'.repeat(20_000) }, { 'a:b': 'v' }, { '': 'v' }, Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`x-${i}`, 'v']))]) assert.throws(() => checkHelperHeaders('x', bad), /headers helper/, JSON.stringify(bad)?.slice(0, 80));
});
