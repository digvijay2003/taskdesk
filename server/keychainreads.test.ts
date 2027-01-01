// The Keychain reads of the Claude login (accounts.ts readItem) never stop the service's event loop (#3391), and two
// updates of the login at once keep both changes. A fake `security` on the PATH, so it runs on Linux too and never
// touches a real Keychain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-keychain-'));
const store = path.join(root, 'item.json');
const bin = path.join(root, 'bin');
fs.mkdirSync(bin);
// Like the real one: -g prints the password on stderr as hex, -X takes it as hex. A read takes 300 ms.
fs.writeFileSync(
  path.join(bin, 'security'),
  `#!${process.execPath}
const fs = require('node:fs');
const a = process.argv.slice(2);
if (a[0] === 'find-generic-password') setTimeout(() => process.stderr.write('password: 0x' + fs.readFileSync(${JSON.stringify(store)}).toString('hex').toUpperCase() + '\\n'), 300);
else if (a[0] === 'add-generic-password') fs.writeFileSync(${JSON.stringify(store)}, Buffer.from(a[a.indexOf('-X') + 1], 'hex'));
else process.exit(1);
`,
  { mode: 0o755 },
);
Object.defineProperty(process, 'platform', { value: 'darwin' });
delete process.env.TASKDESK_MODE;
process.env.HOME = path.join(root, 'home');
process.env.TASKDESK_DATA = path.join(root, 'data');
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const { keychainAuth } = await import('./mcpproxy.ts');
const item = () => JSON.parse(fs.readFileSync(store, 'utf8'));

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('a Keychain read leaves the event loop free, and two logins refreshed at once are both kept', async () => {
  const login = (n: string) => ({ serverName: n, serverUrl: `https://${n}.example.com/mcp`, accessToken: `${n}-old`, refreshToken: `${n}-refresh` });
  fs.writeFileSync(store, JSON.stringify({ claudeAiOauth: { accessToken: 'claude' }, mcpOAuth: { 'one|1': login('one'), 'two|2': login('two') } }));
  const one = keychainAuth('one', 'https://one.example.com/mcp');
  const two = keychainAuth('two', 'https://two.example.com/mcp');

  let ticks = 0;
  const timer = setInterval(() => ticks++, 10);
  const tokens = await one.tokens();
  clearInterval(timer);
  assert.equal(tokens?.access_token, 'one-old');
  assert.ok(ticks >= 5, `the event loop stood still during the read (${ticks} ticks)`);

  await Promise.all([one.saveTokens({ access_token: 'one-new', token_type: 'Bearer' }), two.saveTokens({ access_token: 'two-new', token_type: 'Bearer' })]);
  assert.equal(item().mcpOAuth['one|1'].accessToken, 'one-new');
  assert.equal(item().mcpOAuth['two|2'].accessToken, 'two-new');
  assert.equal(item().mcpOAuth['one|1'].refreshToken, 'one-refresh');
  assert.equal(item().claudeAiOauth.accessToken, 'claude');
});
