// Antigravity OAuth URL parsing & loopback forwarding (server/agylogin.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { forwardToAgyLoopback, parseGoogleAuthUrl, parseGoogleCallbackInput } from './agylogin.ts';

test('parseGoogleAuthUrl distinguishes local loopback redirects from OOB redirects and rejects untrusted hosts', () => {
  const lb = parseGoogleAuthUrl('https://accounts.google.com/o/oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A51121%2Foauth2callback&state=st-1&response_type=code');
  assert.deepEqual(lb, {
    mode: 'loopback',
    url: 'https://accounts.google.com/o/oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A51121%2Foauth2callback&state=st-1&response_type=code',
    state: 'st-1',
    port: 51121,
    path: '/oauth2callback',
  });
  const oob = parseGoogleAuthUrl('https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=st-2');
  assert.deepEqual(oob, {
    mode: 'oob',
    url: 'https://accounts.google.com/o/oauth2/auth?redirect_uri=https%3A%2F%2Fantigravity.google%2Foauth-callback&state=st-2',
    state: 'st-2',
  });
  // Untrusted host, low port, missing state on loopback, or non-https redirect are rejected.
  assert.equal(parseGoogleAuthUrl('https://evil.example.com/o/oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A51121%2Fcb&state=s'), null);
  assert.equal(parseGoogleAuthUrl('https://accounts.google.com/o/oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A80%2Fcb&state=s'), null);
  assert.equal(parseGoogleAuthUrl('https://accounts.google.com/o/oauth2/auth?redirect_uri=http%3A%2F%2F127.0.0.1%3A51121%2Fcb'), null);
  assert.equal(parseGoogleAuthUrl('https://accounts.google.com/o/oauth2/auth?redirect_uri=http%3A%2F%2Fevil.example.com%2Fcb&state=s'), null);
});

test('parseGoogleCallbackInput accepts bare codes and callback URLs while stripping extra query parameters', () => {
  assert.deepEqual(parseGoogleCallbackInput('4/0AQSTgQ-abc_123'), { kind: 'code', code: '4/0AQSTgQ-abc_123' });
  assert.deepEqual(parseGoogleCallbackInput('http://localhost:51121/oauth2callback?code=%20c1%20&state=%20s1%20&extra=drop'), {
    kind: 'url',
    state: 's1',
    code: 'c1',
    error: null,
    query: 'code=c1&state=s1',
  });
  assert.deepEqual(parseGoogleCallbackInput('https://antigravity.google/oauth-callback?code=c2&state=s2'), {
    kind: 'url',
    state: 's2',
    code: 'c2',
    error: null,
    query: 'code=c2&state=s2',
  });
  assert.equal(parseGoogleCallbackInput('not a valid code with spaces'), null);
  assert.equal(parseGoogleCallbackInput('http://localhost:51121/oauth2callback?state=only'), null);
});

test('forwardToAgyLoopback delivers GET strictly to 127.0.0.1:<port><path> and rejects invalid targets', async () => {
  await assert.rejects(forwardToAgyLoopback(80, '/oauth2callback', 'code=c1'), /Invalid Antigravity loopback/);
  await assert.rejects(forwardToAgyLoopback(51121, '/bad?path=1', 'code=c1'), /Invalid Antigravity loopback/);
  let seen = '';
  const srv = http.createServer((req, res) => {
    seen = req.url ?? '';
    res.writeHead(200).end('ok');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  try {
    const res = await forwardToAgyLoopback(port, '/oauth2callback', 'code=c1&state=s1');
    assert.deepEqual(res, { status: 200, ok: true });
    assert.equal(seen, '/oauth2callback?code=c1&state=s1');
  } finally {
    srv.close();
  }
});
