import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'td-secrets-'));
const shm = fs.mkdtempSync(path.join(os.tmpdir(), 'td-shm-'));
process.env.TASKDESK_SECRETS_DIR = path.join(root, 'secrets');
process.env.TASKDESK_SETUP_TMP = shm;
process.env.TASKDESK_ACCOUNT_LEAK_TOKEN = 'sk-ant-oat01-must-not-reach-setup-token-xxxxxxxx'; // private-scan: allow fake token
const ts = await import('./tokenstore.ts');

const TOKEN = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc'; // private-scan: allow fake token
const mode = (p: string) => fs.statSync(p).mode & 0o777;

test.after(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(shm, { recursive: true, force: true });
});

test('tokens are files 0600 in directories 0700, replaced atomically', () => {
  ts.writeToken('acme', TOKEN);
  const file = path.join(root, 'secrets/claude/acme.token');
  assert.equal(mode(file), 0o600);
  assert.equal(mode(path.join(root, 'secrets')), 0o700);
  assert.equal(mode(path.join(root, 'secrets/claude')), 0o700);
  assert.equal(ts.readToken('acme'), TOKEN);
  ts.writeToken('acme', `${TOKEN}x`);
  assert.equal(ts.readToken('acme'), `${TOKEN}x`);
  assert.deepEqual(fs.readdirSync(path.join(root, 'secrets/claude')), ['acme.token']);
  assert.equal(ts.deleteToken('acme'), true);
  assert.equal(ts.readToken('acme'), null);
});

test('bad tokens and ids are refused', () => {
  assert.throws(() => ts.writeToken('a', 'not-a-token'));
  assert.throws(() => ts.writeToken('a', `${TOKEN}\nX=1`));
  assert.throws(() => ts.writeToken('../x', TOKEN));
  assert.equal(ts.readToken('../../etc/passwd'), null);
});

test('provider keys are per person, 0600, names only in listings', () => {
  ts.writeProviderKey('bob', 'OPENROUTER_API_KEY', 'or-key-1');
  assert.equal(ts.readProviderKey('bob', 'OPENROUTER_API_KEY'), 'or-key-1');
  assert.equal(ts.readProviderKey('alice', 'OPENROUTER_API_KEY'), null);
  assert.equal(mode(path.join(root, 'secrets/providers/bob/OPENROUTER_API_KEY')), 0o600);
  assert.equal(mode(path.join(root, 'secrets/providers/bob')), 0o700);
  assert.deepEqual(ts.providerKeyNames('bob'), ['OPENROUTER_API_KEY']);
  assert.throws(() => ts.writeProviderKey('bob', 'bad name', 'x'));
  assert.throws(() => ts.writeProviderKey('Bob/..', 'KEY_X', 'x'));
  assert.throws(() => ts.writeProviderKey('bob', 'KEY_X', 'two words'));
  ts.deleteProviderKey('bob', 'OPENROUTER_API_KEY');
  assert.equal(ts.readProviderKey('bob', 'OPENROUTER_API_KEY'), null);
});

test('the token and the link are read from TUI output', () => {
  const out = `\x1b[2K\x1b[1G\x1b]8;;https://claude.ai/oauth/authorize?code=true&client_id=abc&state=x%20y\x07Sign in\x1b]8;;\x07\r\n\x1b[32m✓\x1b[0m Token: \x1b[1m${TOKEN}\x1b[0m\r\n`;
  assert.equal(ts.extractLoginUrl(out), 'https://claude.ai/oauth/authorize?code=true&client_id=abc&state=x%20y');
  assert.equal(ts.extractToken(out), TOKEN);
  assert.equal(ts.extractToken('no token here sk-ant-api03-short'), null);
});

test('a token cut at the end of the output so far is not taken: it counts once something follows it (#2755)', () => {
  const head = `\x1b[32m✓\x1b[0m Token: \x1b[1m${TOKEN.slice(0, 40)}`;
  assert.equal(ts.extractToken(head), null);
  assert.equal(ts.extractToken(`\x1b[32m✓\x1b[0m Token: \x1b[1m${TOKEN}\x1b[0m`), null, 'a colour code alone is no end');
  assert.equal(ts.extractToken(`${head}${TOKEN.slice(40)}\x1b[0m\r\n`), TOKEN);
  assert.equal(ts.extractToken(`${TOKEN} `), TOKEN);
});

test('wipeDir removes everything below', () => {
  const d = fs.mkdtempSync(path.join(shm, 'w-'));
  fs.mkdirSync(path.join(d, 'a/b'), { recursive: true });
  fs.writeFileSync(path.join(d, 'a/b/.credentials.json'), 'secret');
  ts.wipeDir(d);
  assert.equal(fs.existsSync(d), false);
});

// A stand-in for `claude setup-token`: prints a link, waits for the code, prints the token. Like Claude Code's input,
// it reads raw keystrokes and takes Enter only on its own: "code\r" in one write is a paste and the \r stays text.
function fakeClaude(): string {
  const bin = path.join(root, 'fake-claude');
  fs.writeFileSync(
    bin,
    `#!${process.execPath}
const fs = require('node:fs');
if (process.argv[2] !== 'setup-token') process.exit(9);
if (Object.keys(process.env).some((k) => k.startsWith('TASKDESK_'))) { console.log('env leaked'); process.exit(3); }
fs.writeFileSync(process.env.CLAUDE_CONFIG_DIR + '/.credentials.json', '{"x":1}');
process.stdout.write('Browser didn\\'t open? Use the url below\\r\\n\\x1b[4mhttps://claude.ai/oauth/authorize?client_id=x&state=s\\x1b[24m\\r\\nPaste code here if prompted > ');
process.stdin.setRawMode?.(true);
let buf = '';
process.stdin.on('data', (d) => {
  const s = String(d);
  if (s !== '\\r') { buf += s; process.stdout.write(s); return; }
  const code = buf.trim();
  buf = '';
  if (code === 'good#code-123') {
    process.stdout.write('\\r\\n\\x1b[32mToken:\\x1b[0m ${TOKEN}\\r\\nStore this token securely.\\r\\n');
    setTimeout(() => process.exit(0), 50);
  } else if (code === 'split#code-321') {
    process.stdout.write('\\r\\n\\x1b[32mToken:\\x1b[0m ${TOKEN.slice(0, 40)}');
    setTimeout(() => {
      process.stdout.write('${TOKEN.slice(40)}\\r\\nStore this token securely.\\r\\n');
      setTimeout(() => process.exit(0), 50);
    }, 150);
  } else if (code === 'silent#code-789') {
    process.stdout.write('\\r\\n\\x1b[2KExchanging\\x1b[1Ccode\\r\\n');
  } else {
    process.stdout.write('\\r\\nOAuth\\x1b[1Cerror:\\x1b[1CThat\\x1b[1Ccode\\x1b[1Cwasn\\'t\\x1b[1Caccepted.\\r\\nPress\\x1b[1CEnter\\x1b[1Cto\\x1b[1Cretry.\\r\\n');
  }
});
`,
    { mode: 0o755 },
  );
  return bin;
}

const waitFor = async (id: string, states: string[]) => {
  for (let i = 0; i < 200; i++) {
    const v = ts.getSetupFlow(id)!;
    if (states.includes(v.state)) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`flow stuck in ${ts.getSetupFlow(id)?.state}`);
};

test('setup-token flow: link out, code in, token straight into the store, temp dir wiped, no token in the view', async () => {
  process.env.TASKDESK_CLAUDE = fakeClaude();
  let stored = '';
  const v0 = await ts.startSetupToken({
    startedBy: 'bob',
    onToken: (t) => {
      stored = t;
      ts.writeToken('bob', t);
      return 'bob';
    },
  });
  const v1 = await waitFor(v0.id, ['url', 'failed']);
  assert.equal(v1.state, 'url', v1.message);
  assert.equal(v1.url, 'https://claude.ai/oauth/authorize?client_id=x&state=s');
  assert.throws(() => ts.submitSetupCode(v0.id, 'bad code with spaces'));
  ts.submitSetupCode(v0.id, 'good#code-123');
  const v2 = await waitFor(v0.id, ['done', 'failed']);
  assert.equal(v2.state, 'done', v2.message);
  assert.equal(v2.accountId, 'bob');
  assert.equal(stored, TOKEN);
  assert.equal(ts.readToken('bob'), TOKEN);
  assert.ok(!JSON.stringify(v2).includes('sk-ant-'));
  assert.deepEqual(fs.readdirSync(shm).filter((n) => n.startsWith('td-setup-')), []);
});

test('setup-token flow: a token printed in two pieces is saved whole (#2755)', async () => {
  process.env.TASKDESK_CLAUDE = fakeClaude();
  let stored = '';
  const v = await ts.startSetupToken({ startedBy: 'carol', onToken: (t) => ((stored = t), 'carol') });
  await waitFor(v.id, ['url']);
  ts.submitSetupCode(v.id, 'split#code-321');
  const end = await waitFor(v.id, ['done', 'failed']);
  assert.equal(end.state, 'done', end.message);
  assert.equal(stored, TOKEN);
});

test('setup-token flow: a wrong code ends without a token; cancel ends a running one', async () => {
  process.env.TASKDESK_CLAUDE = fakeClaude();
  const v = await ts.startSetupToken({ startedBy: 'alice', onToken: () => assert.fail('no token expected') });
  await waitFor(v.id, ['url']);
  ts.submitSetupCode(v.id, 'wrong#code-456');
  const end = await waitFor(v.id, ['failed', 'done']);
  assert.equal(end.state, 'failed');
  assert.match(end.message, /^OAuth error: That code wasn't accepted\./);
  assert.ok(!end.message.includes('wrong#code-456'));
  const c = await ts.startSetupToken({ startedBy: 'alice', onToken: () => 'x' });
  await waitFor(c.id, ['url']);
  assert.equal(ts.cancelSetupFlow(c.id)?.state, 'cancelled');
  assert.throws(() => ts.submitSetupCode(c.id, 'good#code-123'));
  assert.deepEqual(fs.readdirSync(shm).filter((n) => n.startsWith('td-setup-')), []);
});

test('setup-token flow: no answer to the code fails after a while with the last line', async () => {
  process.env.TASKDESK_CLAUDE = fakeClaude();
  process.env.TASKDESK_SETUP_CODE_MS = '1500';
  try {
    const v = await ts.startSetupToken({ startedBy: 'ferdinand', onToken: () => assert.fail('no token expected') });
    await waitFor(v.id, ['url']);
    ts.submitSetupCode(v.id, 'silent#code-789');
    assert.equal(ts.getSetupFlow(v.id)!.state, 'code-sent');
    const end = await waitFor(v.id, ['failed', 'done']);
    assert.equal(end.state, 'failed');
    assert.match(end.message, /Exchanging code$/);
    assert.ok(!end.message.includes('silent#code-789'));
  } finally {
    delete process.env.TASKDESK_SETUP_CODE_MS;
  }
});

test('setupCodeError and lastOutputLine read the TUI', () => {
  assert.equal(ts.setupCodeError('\x1b[2K✻\r\nOAuth\x1b[1Cerror:\x1b[1Cbad\r\nPress\x1b[1CEnter\x1b[1Cto\x1b[1Cretry.'), 'OAuth error: bad');
  assert.equal(ts.setupCodeError('✶\r✳\r✢'), null);
  // Recorded from Claude Code after a wrong code (the pasted code shows masked; words are placed with cursor moves).
  const real =
    "\x1b[2A****te5678\x1b[7m \x1b[27m\r\r\n\x1b[38;5;231m✻\x1b[39m Finishing sign-i\x1b[21G…\x1b[23G\x1b[K\r\x1b[1B\x1b[K\r\x1b[8A\r\x1b[1C\x1b[1A" +
    "\x1b[38;5;211mOAuth error: That code wasn't accepted. Sign in again to get a new code.\x1b[39m\r\r\n\r\r\n\x1b[2G\x1b[38;5;153mPress\x1b[8G\x1b[1mEnter\x1b[22m to\x1b[17Gretry.\x1b[39m\r\r\n";
  assert.equal(ts.setupCodeError(real), "OAuth error: That code wasn't accepted. Sign in again to get a new code.");
  assert.equal(ts.lastOutputLine('my-code-1234\r\nhello there\r\n✻', 'my-code-1234'), 'hello there');
  assert.equal(ts.lastOutputLine('Token: sk-ant-oat01-xxxxxxxxxxxxxxxxxxxxxxxx'), ''); // private-scan: allow fake token
});
