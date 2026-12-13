// "Sign in on <computer>" (signinoncomputer.ts): only the provider's own sign-in page opens, as one quoted argument, on
// a Mac, Windows and Linux alike; Codex's page and code come from its login terminal as the tour reads them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { SIGNIN_PURPOSE, isSignInProvider, linkFromTerminal, openCommand, openFailure, originLink, signInLink } from './signinoncomputer.ts';
import { createRequire } from 'node:module';

const OWN = 'https://box.example.com:8444';

test('signInLink: the provider’s sign-in host only, https, no user or port, no character that leaves the quotes', () => {
  assert.equal(signInLink('codex', 'https://auth.openai.com/codex/device'), 'https://auth.openai.com/codex/device');
  assert.equal(signInLink('antigravity', 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&scope=a%20b&state=s'), 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&scope=a%20b&state=s');
  assert.equal(signInLink('openrouter', 'https://openrouter.ai/auth?callback_url=https%3A%2F%2Fbox.example.com%2Foauth%2Fcb%2Fopenrouter&code_challenge=c'), 'https://openrouter.ai/auth?callback_url=https%3A%2F%2Fbox.example.com%2Foauth%2Fcb%2Fopenrouter&code_challenge=c');
  assert.equal(signInLink('openrouter', `${OWN}/oauth/start/abc`, OWN), `${OWN}/oauth/start/abc`, 'the server’s own sign-in address (its start link)');
  for (const [p, u] of [
    ['codex', 'http://auth.openai.com/codex/device'],
    ['codex', 'https://accounts.google.com/x'],
    ['codex', 'https://auth.openai.com:444/x'],
    ['codex', 'https://user:secret@auth.openai.com/x'], // private-scan: allow a made-up user in a link the test refuses
    ['codex', "https://auth.openai.com/x'$(touch /tmp/x)'"],
    ['codex', 'https://auth.openai.com/x`id`'],
    ['codex', 'https://auth.openai.com/x y'],
    ['antigravity', 'https://accounts.google.com.evil.example/x'],
    ['openrouter', 'https://openrouter.ai/settings/keys'],
    ['openrouter', `${OWN}/oauth/cb/openrouter`],
    ['openrouter', 'https://evil.example.com/oauth/start/abc'],
    ['codex', 'file:///etc/passwd'],
  ] as const) assert.equal(signInLink(p, u, OWN), null, `${p} ${u}`);
  assert.equal(signInLink('openrouter', `${OWN}/oauth/start/abc`), null, 'no own address: no start link');
});

test('originLink: OpenRouter’s link only when it comes back to the page’s own address', () => {
  const link = 'https://openrouter.ai/auth?callback_url=https%3A%2F%2Fbox.example.com%2Foauth%2Fcb%2Fopenrouter%3Fstate%3Ds&code_challenge=c';
  assert.equal(originLink(link, 'https://box.example.com'), link);
  assert.equal(originLink(link, 'https://other.example.com'), null);
  assert.equal(originLink(link, ''), null);
});

test('linkFromTerminal: Codex’s device page and code from its colored output; never a link of another host', () => {
  const out = '\x1b[2m$ codex login --device-auth\x1b[0m\r\n1. Open this link in your browser\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n2. Enter this one-time code \x1b[90m(expires in 15 minutes)\x1b[0m\r\n   \x1b[94mABCD-12345\x1b[0m\r\n';
  assert.deepEqual(linkFromTerminal('codex', out), { url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' });
  assert.equal(linkFromTerminal('codex', 'Open https://evil.example.com/codex/device\n'), null);
  assert.equal(linkFromTerminal('codex', 'Open https://auth.openai.com/codex/dev'), null, 'not a whole line yet');
  const g = 'Go to\r\nhttps://accounts.google.com/o/oauth2/v2/auth?client_id=1&state=s\r\nEnter the authorization code: ';
  assert.deepEqual(linkFromTerminal('antigravity', g), { url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=1&state=s', code: null });
});

test('openCommand: open on a Mac, Start-Process on Windows, xdg-open on Linux; the link stays one argument', () => {
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?a=1&b=$HOME;c=(x)';
  assert.equal(openCommand('mac', url), `open '${url}'`);
  assert.equal(openCommand('windows', url), `Start-Process '${url}'`);
  assert.match(openCommand('linux', url), /^command -v xdg-open .*\nnohup xdg-open 'https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?a=1&b=\$HOME;c=\(x\)' >\/dev\/null 2>&1 &$/);
  assert.throws(() => openCommand('mac', "https://x/'"), /Not a sign-in link/);
  // sh hands the link over unchanged (a fake `open` echoes its argument).
  const r = spawnSync('/bin/sh', ['-c', `open() { printf '%s' "$1"; }; ${openCommand('mac', url)}`], { encoding: 'utf8' });
  assert.equal(r.stdout, url);
});

test('openFailure: offline, no xdg-open, an error, an exit code, else none', () => {
  assert.match(openFailure({ exitCode: null, output: '', offline: true, error: 'x' }, 'pc') ?? '', /^pc is offline/);
  assert.match(openFailure({ exitCode: 9, output: 'td-noopen\n' }, 'pc') ?? '', /no default browser/);
  assert.match(openFailure({ exitCode: null, output: '', error: 'refused' }, 'pc') ?? '', /did not open it: refused/);
  assert.match(openFailure({ exitCode: 2, output: '' }, 'pc') ?? '', /exit 2/);
  assert.equal(openFailure({ exitCode: 0, output: '' }, 'pc'), null);
});

test('each provider names its own fixed question on the computer', () => {
  assert.ok(isSignInProvider('codex') && isSignInProvider('openrouter') && !isSignInProvider('claude') && !isSignInProvider(1));
  const { PURPOSES } = createRequire(import.meta.url)('../electron/computeragent.cjs') as { PURPOSES: Record<string, string> };
  for (const p of Object.values(SIGNIN_PURPOSE)) assert.match(PURPOSES[p] ?? '', /sign-in page in your browser here/, p);
});
