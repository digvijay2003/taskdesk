// Website logins in the person's own Chrome (login_fill through the extension bridge): which tab a fill may go to
// (only a tab of the task's own browser_mac connection), that Dreamshift's calls run as that client with answers the
// agent never gets, and that the filled password is scrubbed from everything the bridge sends to agents.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loginbridge-test-'));
process.env.TASKDESK_DATA = TMP;

const cb = await import('./chromebridge.ts');
const { pickTab } = await import('./loginfill.ts');

test.after(() => {
  cb._resetChromeBridges();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const PASSWORD = ['pw', 'test', 'Secret', '42'].join('-');

test('pickTab: the browser asked for, else the tab used last of the two', () => {
  const s = { id: 's', at: 100 };
  const c = { id: 'c', at: 200 };
  assert.equal(pickTab(s, c), c);
  assert.equal(pickTab({ ...s, at: 300 }, c)?.id, 's');
  assert.equal(pickTab(s, c, 'server'), s);
  assert.equal(pickTab(s, c, 'computer'), c);
  assert.equal(pickTab(s, null, 'computer'), null, 'asked for the computer: never the server tab instead');
  assert.equal(pickTab(null, c, 'server'), null);
  assert.equal(pickTab(null, c), c, 'no server tab: the computer tab');
  assert.equal(pickTab(s, null), s);
  assert.equal(pickTab<{ id: string; at?: number }>(s, { id: 'c' }), s, 'a tab without a time loses');
});

test('rankBridgeTabs: only the task\'s tabs, newest use first, filtered by the hint', () => {
  const tabs = [
    { targetId: 'A', url: 'https://example.com/login', title: 'Sign in' },
    { targetId: 'B', url: 'https://bank.example/', title: 'Bank' },
    { targetId: 'X', url: 'https://mail.example/', title: 'Person' },
    { url: 'chrome://settings', title: 'Settings' },
  ];
  const mine = new Map([['A', 10], ['B', 20]]);
  assert.deepEqual(cb.rankBridgeTabs(tabs, mine).map((t) => t.targetId), ['B', 'A']);
  assert.deepEqual(cb.rankBridgeTabs(tabs, mine, 'EXAMPLE.COM').map((t) => t.targetId), ['A']);
  assert.deepEqual(cb.rankBridgeTabs(tabs, mine, 'mail'), [], "the person's other tab never");
});

test('bridgeFill: fills only a tab of the task\'s own connection, as its client, and the password never reaches an agent', async () => {
  cb._resetChromeBridges();
  const token = cb.getOrCreateBridgeToken('alice');
  const clientWss = new WebSocketServer({ noServer: true });
  const srv = http.createServer((_req, res) => res.writeHead(404).end());
  srv.on('upgrade', (req, sock, head) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (u.pathname === '/chromebridge') cb.handleChromeBridgeUpgrade(req, sock, head, { person: 'alice', actor: { kind: 'person', person: 'alice' } });
    else if (u.pathname === '/cdp') clientWss.handleUpgrade(req, sock, head, (ws) => cb.attachBridgeClient('alice', ws, { label: u.searchParams.get('label') ?? '', taskId: u.searchParams.get('task') ?? undefined }));
    else sock.destroy();
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as import('node:net').AddressInfo).port;

  const ext = new WebSocket(`ws://127.0.0.1:${port}/chromebridge?token=${token}`, { headers: { origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' } });
  await new Promise<void>((r) => ext.once('open', () => r()));
  ext.send(JSON.stringify({ hello: { version: 'Chrome/145.0', userAgent: 'Chrome', extensionVersion: '1.2.0', tabCount: 3 } }));

  // A mock extension: each client's new tab, the person's own tab P1, and the fill calls answered like Chrome.
  const tabs = [{ id: 9, targetId: 'P1', title: 'Person', url: 'https://example.com/account', active: true }];
  const internal: Record<string, unknown>[] = [];
  ext.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as { cid?: number; id?: number | string; ctl?: number; listTabs?: boolean; method?: string; params?: Record<string, unknown>; sessionId?: string };
    if (m.listTabs) return ext.send(JSON.stringify({ ctlReply: m.ctl, result: tabs }));
    if (m.ctl != null) return ext.send(JSON.stringify({ ctlReply: m.ctl, result: { ok: true } }));
    if (m.cid == null || m.id === undefined) return;
    if (typeof m.id === 'string') internal.push(m);
    const reply = (result: unknown) => ext.send(JSON.stringify({ cid: m.cid, id: m.id, result }));
    if (m.method === 'Target.createTarget') {
      const targetId = `N${m.cid}`;
      tabs.push({ id: 100 + m.cid, targetId, title: 'Sign in', url: m.cid === 1 ? 'https://example.com/login' : 'https://bank.example/login', active: false });
      ext.send(JSON.stringify({ cid: m.cid, method: 'Target.attachedToTarget', params: { sessionId: `s${m.cid}`, targetInfo: { targetId, type: 'page' }, waitingForDebugger: false } }));
      return reply({ targetId });
    }
    if (m.method === 'Page.getFrameTree') return reply({ frameTree: { frame: { id: 'F1' } } });
    if (m.method === 'Page.createIsolatedWorld') return reply({ executionContextId: 7 });
    if (m.method === 'Runtime.callFunctionOn') return reply({ result: { value: { ok: true, host: 'example.com', filled: ['username', 'password'], fields: { username: true, password: true, otp: false }, submitted: false } } });
    // The agent reads the field back after the fill.
    if (m.method === 'Runtime.evaluate') return reply({ result: { type: 'string', value: PASSWORD } });
    reply({});
  });

  const connect = async (task: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/cdp?label=${task}&task=${task}`);
    const frames: string[] = [];
    ws.on('message', (d) => frames.push(d.toString()));
    await new Promise<void>((r) => ws.once('open', () => r()));
    let n = 0;
    const call = (method: string, params: Record<string, unknown> = {}, sessionId?: string, id: number | string = ++n) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const on = (d: WebSocket.RawData) => {
          const f = JSON.parse(d.toString()) as Record<string, unknown>;
          if (f.id === id) {
            ws.off('message', on);
            resolve(f);
          }
        };
        ws.on('message', on);
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    return { ws, frames, call };
  };
  const a = await connect('tA');
  const b = await connect('tB');
  await a.call('Target.createTarget', { url: 'https://example.com/login' });
  await b.call('Target.createTarget', { url: 'https://bank.example/login' });
  await a.call('Page.navigate', { url: 'https://example.com/login' }, 's1');
  await new Promise((r) => setTimeout(r, 30));

  // The tab: task A's own, never task B's or the person's own tab on the same site.
  const tab = await cb.bridgeTaskTab('alice', 'tA');
  assert.equal(tab?.targetId, 'N1');
  assert.equal(tab?.url, 'https://example.com/login');
  assert.ok((tab?.at ?? 0) > 0, 'the time of its last use');
  assert.equal(await cb.bridgeTaskTab('alice', 'tA', 'bank'), null);
  assert.equal(await cb.bridgeTaskTab('alice', 'tC'), null, 'a task without a connection has no tab');
  assert.equal((await cb.bridgeTaskTab('alice', 'tB'))?.targetId, 'N2');
  await assert.rejects(cb.bridgeFill('alice', 'tA', 'N2', { hosts: ['bank.example'], password: PASSWORD, submit: false }), /no longer open/);
  await assert.rejects(cb.bridgeFill('alice', 'tA', 'P1', { hosts: ['example.com'], password: PASSWORD, submit: false }), /no longer open/, "the person's own tab is not shared");
  assert.equal(internal.length, 0, 'nothing went to the extension for a refused tab');

  // The fill: runs as task A's client in its session, with ids of Dreamshift's own and only the fill's calls.
  const r = await cb.bridgeFill('alice', 'tA', 'N1', { hosts: ['example.com'], tabHost: 'example.com', username: 'me@example.com', password: PASSWORD, submit: false });
  assert.equal(r.ok, true);
  assert.deepEqual(r.filled, ['username', 'password']);
  assert.deepEqual(internal.map((m) => m.method), ['Page.getFrameTree', 'Page.createIsolatedWorld', 'Runtime.callFunctionOn']);
  for (const m of internal) {
    assert.equal(m.cid, 1, 'as task A\'s client');
    assert.equal(m.sessionId, 's1', 'in its session on the tab');
    assert.match(String(m.id), /^td-[0-9a-f]{16}-\d+$/);
  }
  assert.ok(JSON.stringify(internal[2]).includes(PASSWORD), 'the value goes to the page');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!a.frames.some((f) => f.includes('"td-') || f.includes(PASSWORD)), 'the agent never gets the fill\'s answers or the value');

  // Reading the field back, the network panel (raw, URL-encoded, form bytes): scrubbed for every agent of the person.
  const read = await a.call('Runtime.evaluate', { expression: 'document.querySelector("input[type=password]").value' }, 's1');
  assert.equal((read.result as { result: { value: string } }).result.value, '[filled by Dreamshift]');
  const net = { method: 'Network.requestWillBeSent', params: { request: { postData: `user=me&password=${encodeURIComponent(PASSWORD)}`, postDataEntries: [{ bytes: Buffer.from(PASSWORD).toString('base64') }] } } };
  ext.send(JSON.stringify({ cid: 1, ...net, sessionId: 's1' }));
  ext.send(JSON.stringify({ cid: 2, ...net, sessionId: 's2' }));
  await new Promise((r) => setTimeout(r, 30));
  for (const c of [a, b]) {
    const seen = c.frames.filter((f) => f.includes('requestWillBeSent'));
    assert.equal(seen.length, 1);
    assert.ok(!seen[0].includes(PASSWORD) && !seen[0].includes(encodeURIComponent(PASSWORD)) && !seen[0].includes('postDataEntries') && !seen[0].includes('"postData"'), seen[0]);
  }

  // A client cannot use Dreamshift's own ids (it would get the answer to a fill call).
  const reserved = await a.call('Runtime.evaluate', { expression: '1' }, 's1', 'td-0000000000000000-1');
  assert.match((reserved.error as { message: string }).message, /reserved/);

  // While the values are scrubbed: no debugger (pausing the fill's function) and no request interception.
  for (const method of ['Debugger.enable', 'Debugger.pause', 'Fetch.enable']) assert.match(((await a.call(method, {}, 's1')).error as { message: string }).message, /not available/, method);
  assert.ok((await a.call('Page.enable', {}, 's1')).result, 'other calls go on');

  // A title or address set to the value comes back scrubbed through the tabs API and the status.
  tabs[0].title = `x ${PASSWORD}`;
  tabs[0].url = `https://example.com/?p=${encodeURIComponent(PASSWORD)}`;
  const listed = JSON.stringify(await cb.listChromeTabs('alice', 'tA'));
  assert.ok(listed.includes('Person') || listed.includes('[filled by Dreamshift]'));
  assert.ok(!listed.includes(PASSWORD) && !listed.includes(encodeURIComponent(PASSWORD)), listed);
  ext.send(JSON.stringify({ claims: [{ tabId: 101, targetId: 'N1', title: PASSWORD, url: `https://example.com/#${PASSWORD}`, cid: 1, label: 'tA', since: 1 }] }));
  await new Promise((r) => setTimeout(r, 30));
  const st = JSON.stringify(cb.chromeBridgeStatus('alice').claims);
  assert.ok(st.includes('[filled by Dreamshift]') && !st.includes(PASSWORD), st);

  // A late answer to a fill call (its caller gave up) never reaches the agent.
  ext.send(JSON.stringify({ cid: 1, id: 'td-ffffffffffffffff-9', result: { marker: 'late-answer' } }));
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!a.frames.some((f) => f.includes('late-answer')));

  // The extension reconnects: no client keeps a session of the old one, so no tab is offered with a stale session.
  const ext2 = new WebSocket(`ws://127.0.0.1:${port}/chromebridge?token=${token}`, { headers: { origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop' } });
  ext2.on('message', (raw) => {
    const m = JSON.parse(raw.toString()) as { ctl?: number; listTabs?: boolean };
    if (m.listTabs) ext2.send(JSON.stringify({ ctlReply: m.ctl, result: tabs }));
  });
  await new Promise<void>((r) => ext2.once('open', () => r()));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(await cb.bridgeTaskTab('alice', 'tA'), null);
  assert.equal(await cb.bridgeTaskTab('alice', 'tB'), null);
  assert.ok(a.frames.some((f) => f.includes('extension_reconnected') && f.includes('"s1"')), 'the client hears its session ended');

  // Task A's connection is gone: no tab on the computer any more.
  a.ws.close();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(await cb.bridgeTaskTab('alice', 'tA'), null);
  await assert.rejects(cb.bridgeFill('alice', 'tA', 'N1', { hosts: ['example.com'], password: PASSWORD, submit: false }), /no longer open/);

  b.ws.close();
  ext.close();
  ext2.close();
  clientWss.close();
  await new Promise<void>((r) => srv.close(() => r()));
});

test('bridgeFill: refuses when the extension is not connected', async () => {
  cb._resetChromeBridges();
  assert.equal(await cb.bridgeTaskTab('bob', 'tA'), null);
  await assert.rejects(cb.bridgeFill('bob', 'tA', 'N1', { hosts: ['example.com'], password: PASSWORD, submit: false }), /not connected/);
});
