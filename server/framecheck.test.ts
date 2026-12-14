import { test } from 'node:test';
import assert from 'node:assert/strict';
import { frameAllowed } from './framecheck.ts';

test('frameAllowed: X-Frame-Options and frame-ancestors decide', () => {
  assert.equal(frameAllowed({}), true);
  assert.equal(frameAllowed({ 'x-frame-options': 'DENY' }), false);
  assert.equal(frameAllowed({ 'x-frame-options': 'SAMEORIGIN' }), false);
  assert.equal(frameAllowed({ 'content-security-policy': "default-src 'self'; frame-ancestors 'none'" }), false);
  assert.equal(frameAllowed({ 'content-security-policy': "frame-ancestors 'self' https://example.com" }), false);
  assert.equal(frameAllowed({ 'content-security-policy': 'frame-ancestors *' }), true);
  assert.equal(frameAllowed({ 'content-security-policy': "script-src 'self'" }), true);
});
