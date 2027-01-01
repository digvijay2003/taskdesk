const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('./platform.cjs');

test('Chrome on Windows: per machine first, then per person; none found means the default browser', () => {
  const env = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local' };
  assert.deepEqual(p.chromeCandidates(env), [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe',
  ]);
  const perPerson = 'C:\\Users\\alice\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
  assert.equal(p.findChrome('win32', env, (f) => f === perPerson), perPerson);
  assert.equal(p.findChrome('win32', env, () => false), null);
});

test('Chrome on the Mac: /Applications or ~/Applications, else null (the default browser opens the page)', () => {
  const sys = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const own = '/Users/alice/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  assert.equal(p.findChrome('darwin', { HOME: '/Users/alice' }, (f) => f === sys), sys);
  assert.equal(p.findChrome('darwin', { HOME: '/Users/alice' }, (f) => f === own), own);
  assert.equal(p.findChrome('darwin', { HOME: '/Users/alice' }, () => false), null);
});

test('Chrome on Linux comes from the PATH', () => {
  assert.equal(p.findChrome('linux', { PATH: '/usr/local/bin:/usr/bin' }, (f) => f === '/usr/bin/chromium'), '/usr/bin/chromium');
});

test('the approval window without open -a', () => {
  assert.deepEqual(p.chromeAppArgs(['-na', 'Google Chrome', '--args', '--app=https://example.com/', '--window-size=460,720']), ['--app=https://example.com/', '--window-size=460,720']);
});

test('menu keys: ⌘ on the Mac, Ctrl elsewhere', () => {
  assert.equal(p.accel('Cmd+N', 'darwin'), 'Cmd+N');
  assert.equal(p.accel('Cmd+N', 'win32'), 'Ctrl+N');
  assert.equal(p.accel('Shift+A', 'win32'), 'Shift+A');
  assert.equal(p.accel(undefined, 'win32'), undefined);
});

test('--server=… from the command line', () => {
  assert.equal(p.serverArg(['Taskdesk.exe', '--server=https://taskdesk.example.com']), 'https://taskdesk.example.com');
  assert.equal(p.serverArg(['Taskdesk.exe']), null);
});

test('restartArgs: a link that opened the app and a --server= pick are not handed to the new process', () => {
  assert.deepEqual(p.restartArgs(['--no-sandbox', 'taskdesk://join?k=abc', '--server=https://taskdesk.example.com', 'x y']), ['--no-sandbox', 'x y']);
  assert.deepEqual(p.restartArgs(['TASKDESK://setup?c=tdc1_x']), [], 'the scheme match is not case-sensitive');
  assert.deepEqual(p.restartArgs(['--safe', 'https://taskdesk.example.com']), ['--safe', 'https://taskdesk.example.com']);
  assert.deepEqual(p.restartArgs(null), []);
});

test('Windows: PowerShell runs a script encoded', () => {
  const args = p.powershellArgs(p.PASTE_SCRIPT);
  assert.deepEqual(args.slice(0, 2), ['-NoProfile', '-NonInteractive']);
  assert.equal(Buffer.from(args.at(-1), 'base64').toString('utf16le'), p.PASTE_SCRIPT);
});

test('macOS-only app calls stay behind a Mac check (app.isActive threw in the main process on Windows)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const macOnly = /\bapp\.(isActive|isHidden|setActivationPolicy|dock)\b/;
  const bad = [];
  for (const f of fs.readdirSync(__dirname).filter((n) => n.endsWith('.cjs') && !n.endsWith('.test.cjs'))) {
    fs.readFileSync(path.join(__dirname, f), 'utf8').split('\n').forEach((line, i) => {
      if (macOnly.test(line) && !/^\s*\/\//.test(line) && !/\bMAC\b|darwin/.test(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('keyLabel: symbols on the Mac, words elsewhere', () => {
  const { keyLabel } = require('./platform.cjs');
  assert.equal(keyLabel('Shift+A', 'darwin'), '⇧A');
  assert.equal(keyLabel('Shift+D, C', 'darwin'), '⇧D, C');
  assert.equal(keyLabel('Enter', 'darwin'), '↵');
  assert.equal(keyLabel('Cmd+K', 'win32'), 'Ctrl+K');
  assert.equal(keyLabel('Shift+A', 'linux'), 'Shift+A');
  assert.equal(keyLabel('G T', 'darwin'), 'G T');
});

test('keysToSpec, specToKeys and isMenuAccel: Plus token and no native accelerator for bare or Shift-only keys', () => {
  assert.equal(p.keysToSpec('⌘+'), 'Cmd+Plus');
  assert.equal(p.specToKeys('Cmd+Plus'), '⌘+');
  assert.equal(p.keyLabel('Cmd+Plus', 'darwin'), '⌘+');
  assert.equal(p.keyLabel('Cmd+Plus', 'win32'), 'Ctrl+Plus');
  assert.equal(p.keysToSpec('C'), 'C');
  assert.equal(p.keysToSpec('⇧N'), 'Shift+N');
  assert.equal(p.keysToSpec('G T'), null);
  assert.equal(p.isMenuAccel('Cmd+N'), true);
  assert.equal(p.isMenuAccel('Alt+N'), true);
  assert.equal(p.isMenuAccel('Cmd+Plus'), true);
  assert.equal(p.isMenuAccel('C'), false);
  assert.equal(p.isMenuAccel('Shift+N'), false);
  assert.equal(p.isMenuAccel('Enter'), false);
  assert.equal(p.isMenuAccel(null), false);
});
