// Codex browser sign-in through `codex app-server` `account/login/start { type: "chatgpt" }` (server/codexlogin.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import {
  _resetCodexLogins,
  cancelCodexLogin,
  forwardToCodexLoopback,
  getCodexLogin,
  parseCodexAuthUrl,
  parseCodexCallback,
  startCodexLogin,
  submitCodexCallback,
} from './codexlogin.ts';
import type { Provider } from './providers.ts';

const provider: Provider = { id: 'codex', name: 'ChatGPT', kind: 'codex' } as Provider;

function fakeAppServer(opts: { port?: number; state?: string; loginId?: string; startError?: string; authUrl?: string } = {}) {
  const port = opts.port ?? 1455;
  const state = opts.state ?? 'st-xyz-123';
  const loginId = opts.loginId ?? 'login-1';
  const authUrl = opts.authUrl ?? `https://auth.openai.com/oauth/authorize?response_type=code&client_id=app_test&redirect_uri=${encodeURIComponent(`http://127.0.0.1:${port}/auth/callback`)}&state=${state}`;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const proc = Object.assign(new EventEmitter(), {
    stdin,
    stdout,
    stderr,
    killed: false,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill(signal: NodeJS.Signals = 'SIGTERM') {
      this.killed = true;
      queueMicrotask(() => {
        proc.signalCode = signal;
        proc.emit('exit', null, signal);
        proc.emit('close', null, signal);
      });
      return true;
    },
  });
  const send = (obj: object) => stdout.write(`${JSON.stringify(obj)}\n`);
  const sendRaw = (line: string) => stdout.write(`${line}\n`);
  const received: Record<string, unknown>[] = [];
  let buf = '';
  stdin.setEncoding('utf8').on('data', (chunk: string) => {
    buf += chunk;
    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const m = JSON.parse(line) as { id?: number; method?: string; params?: Record<string, unknown> };
      received.push(m);
      if (m.id === 1 && m.method === 'initialize') send({ id: 1, result: { userAgent: 'codex/0.177' } });
      if (m.id === 2 && m.method === 'account/login/start') {
        if (opts.startError) send({ id: 2, error: { code: -32000, message: opts.startError } });
        else send({ id: 2, result: { type: 'chatgpt', loginId, authUrl } });
      }
    }
  });
  return {
    proc,
    received,
    sendRaw,
    complete: (success: boolean, error?: string) => send({ method: 'account/login/completed', params: { loginId, success, ...(error ? { error } : {}) } }),
  };
}

test('parseCodexAuthUrl accepts only OpenAI authorize URLs with a local 127.0.0.1/localhost callback port', () => {
  const ok = parseCodexAuthUrl('https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=s1');
  assert.deepEqual(ok, {
    url: 'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=s1',
    state: 's1',
    port: 1455,
    path: '/auth/callback',
  });
  assert.equal(parseCodexAuthUrl('https://evil.example.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback&state=s1'), null);
  assert.equal(parseCodexAuthUrl('https://auth.openai.com/oauth/authorize?redirect_uri=https%3A%2F%2Fevil.example.com%2Fcb&state=s1'), null);
  assert.equal(parseCodexAuthUrl('https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A80%2Fauth%2Fcallback&state=s1'), null);
  assert.equal(parseCodexAuthUrl('https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback'), null);
});

test('parseCodexCallback extracts code/error/state and strips unexpected query params', () => {
  const c = parseCodexCallback('http://localhost:1455/auth/callback?code=abc&state=s1&extra=dropme');
  assert.deepEqual(c, { state: 's1', code: 'abc', error: null, query: 'code=abc&state=s1' });
  const e = parseCodexCallback('http://127.0.0.1:1455/auth/callback?error=access_denied&error_description=no&state=s1');
  assert.deepEqual(e, { state: 's1', code: null, error: 'access_denied', query: 'state=s1&error=access_denied&error_description=no' });
  assert.equal(parseCodexCallback('not-a-url'), null);
  assert.equal(parseCodexCallback('http://127.0.0.1:1455/auth/callback?code=abc'), null);
});

test('startCodexLogin + submitCodexCallback forwards strictly to Codex loopback port and finishes on account/login/completed', async () => {
  _resetCodexLogins();
  // Real local HTTP server standing in for Codex's loopback callback listener.
  let seenPath = '';
  let fake!: ReturnType<typeof fakeAppServer>;
  const srv = http.createServer((req, res) => {
    seenPath = req.url ?? '';
    res.writeHead(200).end('ok');
    // Codex emits account/login/completed after receiving the loopback GET.
    fake.complete(true);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  let succeeded = 0;
  try {
    fake = fakeAppServer({ port, state: 'st-real-1' });
    const v = await startCodexLogin({
      provider,
      person: 'alice',
      onSuccess: () => succeeded++,
      deps: { spawnAppServer: () => fake.proc, forward: forwardToCodexLoopback },
    });
    assert.equal(v.state, 'url');
    assert.equal(v.loopbackPort, port);
    assert.ok(v.url?.startsWith('https://auth.openai.com/'));

    // Another person cannot read or submit to Alice's flow.
    assert.throws(() => getCodexLogin(v.id, 'codex', 'bob'), /No such sign-in/);
    await assert.rejects(submitCodexCallback(v.id, 'codex', 'bob', `http://127.0.0.1:${port}/auth/callback?code=c1&state=st-real-1`), /No such sign-in/);
    // Wrong state is rejected before forwarding.
    await assert.rejects(submitCodexCallback(v.id, 'codex', 'alice', `http://127.0.0.1:${port}/auth/callback?code=c1&state=wrong`), /another sign-in/);
    assert.equal(seenPath, '');

    // Even if pasted URL has a different host/port, forwardToCodexLoopback ONLY contacts 127.0.0.1:<codexPort>.
    const done = await submitCodexCallback(v.id, 'codex', 'alice', 'http://evil.example.com:9999/other?code=c-ok&state=st-real-1');
    assert.equal(done.state, 'done');
    assert.equal(seenPath, '/auth/callback?code=c-ok&state=st-real-1');
    assert.equal(succeeded, 1);
    assert.equal(fake.proc.killed, true);
  } finally {
    srv.close();
    _resetCodexLogins();
  }
});

test('failed completion and cancellation stop Codex cleanly', async () => {
  _resetCodexLogins();
  const f1 = fakeAppServer({ state: 'st-fail' });
  const v1 = await startCodexLogin({
    provider,
    person: 'alice',
    deps: {
      spawnAppServer: () => f1.proc,
      forward: async () => {
        f1.complete(false, 'OAuth exchange failed');
        return { status: 400, ok: false };
      },
    },
  });
  const res = await submitCodexCallback(v1.id, 'codex', 'alice', 'http://127.0.0.1:1455/auth/callback?code=bad&state=st-fail');
  assert.equal(res.state, 'failed');
  assert.match(res.message, /OAuth exchange failed/);
  assert.equal(f1.proc.killed, true);

  const f2 = fakeAppServer({ state: 'st-cancel' });
  const v2 = await startCodexLogin({ provider, person: 'alice', deps: { spawnAppServer: () => f2.proc } });
  const cancelled = cancelCodexLogin(v2.id, 'codex', 'alice');
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(f2.proc.killed, true);
  _resetCodexLogins();
});

test('non-object JSON lines do not crash, non-ok forward or timeout rejects, and concurrent callbacks deduplicate', async () => {
  _resetCodexLogins();
  const f1 = fakeAppServer({ state: 'st-prim' });
  let forwards = 0;
  let releaseForward!: () => void;
  const v1 = await startCodexLogin({
    provider,
    person: 'alice',
    deps: {
      spawnAppServer: () => f1.proc,
      forward: () => {
        forwards++;
        return new Promise((resolve) => {
          releaseForward = () => {
            f1.complete(true);
            resolve({ status: 200, ok: true });
          };
        });
      },
    },
  });
  // Primitives and arrays on stdout must be ignored without throwing.
  f1.sendRaw('null');
  f1.sendRaw('123');
  f1.sendRaw('[1,2]');
  const url = 'http://127.0.0.1:1455/auth/callback?code=%20c1%20&state=%20st-prim%20';
  const pA = submitCodexCallback(v1.id, 'codex', 'alice', url);
  const pB = submitCodexCallback(v1.id, 'codex', 'alice', url);
  releaseForward();
  const [rA, rB] = await Promise.all([pA, pB]);
  assert.equal(forwards, 1, 'concurrent callback submissions must forward only once');
  assert.equal(rA.state, 'done');
  assert.equal(rB.state, 'done');

  // Non-ok forward when Codex never completes must reject with HTTP status.
  const f2 = fakeAppServer({ state: 'st-400' });
  const v2 = await startCodexLogin({
    provider,
    person: 'alice',
    deps: { spawnAppServer: () => f2.proc, forward: async () => ({ status: 400, ok: false }) },
  });
  await assert.rejects(submitCodexCallback(v2.id, 'codex', 'alice', 'http://127.0.0.1:1455/auth/callback?code=c&state=st-400'), /HTTP 400/);

  // Timeout waiting for account/login/completed must reject rather than returning stale state=url.
  const f3 = fakeAppServer({ state: 'st-timeout' });
  const v3 = await startCodexLogin({
    provider,
    person: 'alice',
    deps: { spawnAppServer: () => f3.proc, forward: async () => ({ status: 200, ok: true }) },
  });
  await assert.rejects(submitCodexCallback(v3.id, 'codex', 'alice', 'http://127.0.0.1:1455/auth/callback?code=c&state=st-timeout', 5), /did not finish in time/);
  _resetCodexLogins();
});

test('a failure line from Codex is cut at 240 without half an emoji', async () => {
  _resetCodexLogins();
  const f = fakeAppServer();
  const v = await startCodexLogin({ provider, person: 'alice', deps: { spawnAppServer: () => f.proc } });
  assert.equal(v.state, 'url');
  f.proc.stderr.write(`${'e'.repeat(239)}📅tail\n`);
  await new Promise((r) => setImmediate(r)); // flush the stderr data event
  f.proc.emit('close', 1);
  const after = getCodexLogin(v.id, 'codex', 'alice');
  assert.equal(after.state, 'failed');
  assert.ok(!/[\uD800-\uDBFF]/.test(after.message), 'no half of a surrogate pair');
  // The kept stderr tail is 1,000 units: its front cut never splits an emoji either.
  _resetCodexLogins();
  const g = fakeAppServer();
  const w = await startCodexLogin({ provider, person: 'alice', deps: { spawnAppServer: () => g.proc } });
  g.proc.stderr.write(`a📅${'x'.repeat(999)}`);
  await new Promise((r) => setImmediate(r));
  g.proc.emit('close', 1);
  const cut = getCodexLogin(w.id, 'codex', 'alice');
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cut.message), 'no half of a surrogate pair');
  _resetCodexLogins();
});
