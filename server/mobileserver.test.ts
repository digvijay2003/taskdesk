import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed } from './mobile.ts';

// Settings › Maintenance in the phone apps: the version and the server's updates (routes/update.ts decides who may change what).
test('the phone may read the version and the server updates, and ask for an update', () => {
  assert.equal(allowed('GET', ['api', 'version']), true);
  assert.equal(allowed('GET', ['api', 'server-update']), true);
  assert.equal(allowed('POST', ['api', 'server-update']), true);
  assert.equal(allowed('POST', ['api', 'version']), false);
  assert.equal(allowed('POST', ['api', 'update-channel']), false);
  assert.equal(allowed('GET', ['api', 'server-update', 'x']), false);
});

test('the phone may read and configure Server Security in Maintenance', () => {
  assert.equal(allowed('GET', ['api', 'server-security']), true);
  assert.equal(allowed('POST', ['api', 'server-security', 'settings']), true);
  assert.equal(allowed('POST', ['api', 'server-security']), false);
  assert.equal(allowed('POST', ['api', 'server-security', 'action']), false);
});

test('the phone may manage places like the web (the route checks admin)', () => {
  assert.equal(allowed('GET', ['api', 'places']), true);
  assert.equal(allowed('POST', ['api', 'places']), true);
  assert.equal(allowed('POST', ['api', 'places', 'default']), true);
  assert.equal(allowed('POST', ['api', 'places', 'gpu', 'remove']), true);
  assert.equal(allowed('DELETE', ['api', 'places', 'gpu']), false);
  assert.equal(allowed('POST', ['api', 'places', 'gpu']), false);
});
