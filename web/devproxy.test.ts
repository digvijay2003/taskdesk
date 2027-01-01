import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import config from '../vite.config.ts';

test('the dev server proxy leaves the web source files to Vite', () => {
  const rules = Object.keys((config as { server: { proxy: Record<string, unknown> } }).server.proxy);
  // Vite's rule: a key that starts with ^ is a regular expression, any other key is a path prefix.
  const proxied = (url: string) => rules.some((key) => (key.startsWith('^') ? new RegExp(key).test(url) : url.startsWith(key)));
  assert.deepEqual(readdirSync(new URL('.', import.meta.url)).filter((name) => proxied(`/${name}`)), []);
  assert.ok(proxied('/api/me'), 'API calls still reach the server');
});
