import { after, mock, test } from 'node:test';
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
const { proxyServer, closeProxies, MacStdioTransport } = await import('./mcpproxy.ts');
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

// A stdio MCP server that holds every tools/call until the file `go` exists, and leaves when stdin ends (writing the file `exited` first).
const SLOW_SERVER = `
const fs = require('fs'), dir = process.argv[1];
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const hold = (id) => fs.existsSync(dir + '/go') ? send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'done' }] } }) : setTimeout(() => hold(id), 5);
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\\n')) >= 0; ) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'slow', version: '1' } } });
    else if (m.method === 'tools/call') { fs.writeFileSync(dir + '/started', '1'); hold(m.id); }
  }
});
process.stdin.on('end', () => { fs.writeFileSync(dir + '/exited', '1'); process.exit(0); });
`;

test('a tool call that runs past the idle time keeps its shared connector open', async () => {
  const work = fs.mkdtempSync(path.join(dir, 'slow-'));
  const cfg = { type: 'stdio', command: process.execPath, args: ['-e', SLOW_SERVER, work] };
  const inst = (proxyServer('slow', cfg as never, work) as unknown as { instance: { connect(t: unknown): Promise<void> } }).instance;
  const got: { result?: unknown; error?: { message: string } }[] = [];
  const t: { start(): Promise<void>; send(m: never): Promise<void>; close(): Promise<void>; onmessage?: (m: unknown) => void } = {
    start: async () => {},
    send: async (m) => void got.push(m),
    close: async () => {},
  };
  // A local poll on purpose: testuntil's until() runs on the mocked timers and Date; setImmediate is not mocked.
  const poll = async (ok: () => boolean) => {
    for (const end = performance.now() + 15_000; !ok() && performance.now() < end; ) await new Promise((r) => setImmediate(r));
    assert.ok(ok(), 'timed out waiting for the connector');
  };
  try {
    await inst.connect(t);
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
    t.onmessage!({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'slow', arguments: {} } });
    await poll(() => fs.existsSync(path.join(work, 'started')));
    mock.timers.tick(15 * 60_000 + 2000); // 15 minutes since the call started, and it is still running
    fs.writeFileSync(path.join(work, 'go'), '1');
    await poll(() => got.length > 0);
    assert.equal(got.length, 1);
    assert.ok(got[0].result, `expected the tool result, got ${JSON.stringify(got[0])}`);
    // The call has ended: the connection must still close after the idle time (the child leaves on stdin EOF).
    assert.ok(!fs.existsSync(path.join(work, 'exited')), 'the connector must still be open right after the call');
    mock.timers.tick(15 * 60_000 + 2000);
    await poll(() => fs.existsSync(path.join(work, 'exited')));
  } finally {
    mock.timers.reset();
  }
});

test('a computer connector message over the read limit ends that connector, not the service (#1864)', () => {
  const t = new MacStdioTransport({ person: null, argv: ['cua-driver'], label: 'demo' });
  const errors: string[] = [];
  const messages: unknown[] = [];
  let closed = 0;
  t.onerror = (e) => errors.push(e.message);
  t.onmessage = (m) => messages.push(m);
  t.close = async () => {
    closed++;
  };
  // 11 MiB with no newline yet: one huge tool result. Before the fix this threw out of the stdout listener.
  assert.doesNotThrow(() => t.onData(Buffer.alloc(11 * 1024 * 1024, 65)));
  assert.deepEqual(errors, ['ReadBuffer exceeded maximum size of 10485760 bytes']);
  assert.equal(closed, 1);
  // The buffer starts empty again: a normal message after it is read.
  t.onData(Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }) + '\n'));
  assert.deepEqual(messages, [{ jsonrpc: '2.0', id: 1, result: {} }]);
});

test('a kit connector whose account changed gets a new cache key, so new sessions get its new instructions', async () => {
  const { kitStamp } = await import('./mcpproxy.ts');
  const kit = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kit-'));
  const file = path.join(kit, 'connectors.json');
  try {
    assert.equal(kitStamp('google-demo', file), '', 'no kit file: no stamp');
    fs.writeFileSync(file, JSON.stringify({ connectors: { 'google-demo': { email: 'old@example.com' } } }));
    const before = kitStamp('google-demo', file);
    assert.match(before, /old@example\.com/);
    assert.equal(kitStamp('google-demo#task1', file), before, 'a per-session copy has the same stamp');
    assert.equal(kitStamp('other', file), '', 'a connector the kit does not manage');
    assert.equal(kitStamp('google-demo@alice', file), '', "a person's connector: their own kit, not this one");
    fs.writeFileSync(file, JSON.stringify({ connectors: { 'google-demo': { email: 'new@example.com' } } }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); // a new mtime even on a coarse clock
    const after = kitStamp('google-demo', file);
    assert.notEqual(after, before);
    assert.match(after, /new@example\.com/);
    fs.writeFileSync(file, '{ broken');
    fs.utimesSync(file, new Date(), new Date(Date.now() + 10000));
    assert.equal(kitStamp('google-demo', file), '', 'a broken file counts as no entry');
  } finally {
    fs.rmSync(kit, { recursive: true, force: true });
  }
});

test('a new session after a kit account change gets the new instructions, not the cached ones', async () => {
  const kit = fs.mkdtempSync(path.join(os.tmpdir(), 'td-kit-e2e-'));
  const file = path.join(kit, 'connectors.json');
  const said = path.join(kit, 'account');
  const before = process.env.TASKDESK_KIT_HOME;
  process.env.TASKDESK_KIT_HOME = kit;
  // A connector whose instructions name the account it is signed in with (like the Google connector).
  const named = `
    const fs = require('node:fs');
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      const result = method === 'initialize'
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'acct', version: '1' }, instructions: 'Connected account: ' + fs.readFileSync(${JSON.stringify(said)}, 'utf8') }
        : { tools: [] };
      console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  `;
  const instructions = async (session: string) => {
    const connector = proxyServer('kitacct', { command: process.execPath, args: ['-e', named] }, dir);
    registerEngineServers(session, { kitacct: connector });
    try {
      const r = await handleEngineMcp(session, 'kitacct', { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
      return (r?.result as { instructions?: string } | undefined)?.instructions;
    } finally {
      dropEngineServers(session);
    }
  };
  try {
    fs.writeFileSync(said, 'old@example.com');
    fs.writeFileSync(file, JSON.stringify({ connectors: { kitacct: { email: 'old@example.com' } } }));
    assert.equal(await instructions('s1'), 'Connected account: old@example.com');
    // The person signs the connector in with another account: the kit's entry and the server's answer change.
    fs.writeFileSync(said, 'new@example.com');
    fs.writeFileSync(file, JSON.stringify({ connectors: { kitacct: { email: 'new@example.com' } } }));
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    assert.equal(await instructions('s2'), 'Connected account: new@example.com');
  } finally {
    if (before === undefined) delete process.env.TASKDESK_KIT_HOME;
    else process.env.TASKDESK_KIT_HOME = before;
    fs.rmSync(kit, { recursive: true, force: true });
  }
});

test('pruneCache drops stale entries and keeps only the newest hashed entry per connector prefix', async () => {
  const { pruneCache } = await import('./mcpproxy.ts');
  const now = Date.now();
  const entries = {
    'google-work@alice:aaaaaaaaaaaa': { at: now - 3600_000, init, lists },
    'google-work@alice:bbbbbbbbbbbb': { at: now - 1000, init, lists },
    'google-work@alice:cccccccccccc': { at: now - 7200_000, init, lists },
    'google-work@bob:111111111111': { at: now - 5000, init, lists },
    'stale@alice:dddddddddddd': { at: now - 72 * 3600_000, init, lists },
    browser_mac: { at: now - 5000, init, lists },
  };
  const gone = pruneCache(entries, now);
  assert.equal(gone, 3);
  assert.deepEqual(Object.keys(entries).sort(), ['browser_mac', 'google-work@alice:bbbbbbbbbbbb', 'google-work@bob:111111111111']);
});

test('rotating OAuth headers opens a fresh upstream connection while reusing the cached tool list', async () => {
  const http = await import('node:http');
  let listCalls = 0;
  const seenTokens: string[] = [];
  const srv = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const m = JSON.parse(body) as { id?: number; method: string };
    if (m.id === undefined) return void res.writeHead(202).end();
    let result: unknown;
    if (m.method === 'initialize') result = { protocolVersion: '2025-06-18', ...init };
    else if (m.method === 'tools/list') {
      listCalls++;
      result = { tools: [{ name: 'search' }] };
    } else {
      seenTokens.push(String(req.headers.authorization ?? ''));
      result = { content: [{ type: 'text', text: String(req.headers.authorization ?? '') }] };
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/mcp`;
  try {
    const callWith = async (session: string, token: string) => {
      const conn = proxyServer('oauth-demo@alice', { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } as never, dir);
      registerEngineServers(session, { oauth: conn });
      try {
        await handleEngineMcp(session, 'oauth', { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
        const l = await handleEngineMcp(session, 'oauth', { id: 2, method: 'tools/list' });
        assert.deepEqual(l?.result, { tools: [{ name: 'search' }] });
        const c = await handleEngineMcp(session, 'oauth', { id: 3, method: 'tools/call', params: { name: 'search', arguments: {} } });
        return (c?.result as { content?: { text?: string }[] } | undefined)?.content?.[0]?.text;
      } finally {
        dropEngineServers(session);
      }
    };
    assert.equal(await callWith('o1', 'tok-1'), 'Bearer tok-1');
    assert.equal(await callWith('o2', 'tok-2'), 'Bearer tok-2');
    assert.equal(listCalls, 1, 'rotating Authorization header should reuse the cached tools/list');
    assert.deepEqual(seenTokens, ['Bearer tok-1', 'Bearer tok-2'], 'tools/call must still use the new Authorization header');
  } finally {
    srv.close();
  }
});

test('a connector login that ran out names this computer, not a Mac (the same on Windows and Linux)', async (t) => {
  if ((await import('./mode.ts')).isServer()) return t.skip('a server names itself');
  const { keychainAuth } = await import('./mcpproxy.ts');
  const auth = keychainAuth('notion', 'https://mcp.example.com/mcp');
  assert.throws(() => auth.redirectToAuthorization(new URL('https://example.com/authorize')), /needs a new login on this computer: open Claude Code on it, run \/mcp and pick notion\./);
  assert.throws(() => auth.codeVerifier(), /notion needs a new login on this computer\./);
});
