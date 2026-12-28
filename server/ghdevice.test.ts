import test from 'node:test';
import assert from 'node:assert/strict';
import { githubDeviceOf } from './ghdevice.ts';

test('githubDeviceOf: the code from the kit\'s output, the fixed GitHub page, done and ok from the exit code', () => {
  const out = '\x1b[2m$ taskdesk github login\x1b[0m\r\nYour one-time code: \x1b[1mWDJB-MJHT\x1b[0m\r\nType it at https://github.com/login/device (on any device), then authorize "Dreamshift Agents".\r\n';
  assert.deepEqual(githubDeviceOf(out, null), { code: 'WDJB-MJHT', url: 'https://github.com/login/device', done: false, ok: false });
  assert.deepEqual(githubDeviceOf(out, 0), { code: 'WDJB-MJHT', url: 'https://github.com/login/device', done: true, ok: true });
  assert.equal(githubDeviceOf(out, 1).ok, false);
});

test('githubDeviceOf: no code yet; a later code wins; another address in the output is never the page', () => {
  assert.equal(githubDeviceOf('$ taskdesk github login\r\n', null).code, null);
  const two = 'Your one-time code: AAAA-1111\r\nexpired\r\nYour one-time code: BBBB-2222\r\nType it at https://evil.example.com/login/device\r\n';
  const r = githubDeviceOf(two, null);
  assert.equal(r.code, 'BBBB-2222');
  assert.equal(r.url, 'https://github.com/login/device');
});
