// Report a bug: the web dialog's pure parts (web/bugreport.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canSend, clientInfo, dataUrlBytes, platformOf, reportBody, statusText } from './bugreport.ts';

test('platformOf: the desktop app by its OS, else web', () => {
  assert.equal(platformOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Electron/39', true), 'mac');
  assert.equal(platformOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Electron/39', true), 'windows');
  assert.equal(platformOf('Mozilla/5.0 (X11; Linux x86_64) Electron/39', true), 'linux');
  assert.equal(platformOf('Mozilla/5.0 (Windows NT 10.0) Chrome/140', false), 'web');
});

test('clientInfo: screen and agent', () => {
  const c = clientInfo({ navigator: { userAgent: 'UA' }, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 2 }, false, 'abc');
  assert.deepEqual(c, { platform: 'web', version: 'abc', screen: '1200×800 @2x', userAgent: 'UA' });
});

test('reportBody: steps only with a task, the picture only when ticked and taken', () => {
  const parts = { system: true, errors: true, steps: true, screenshot: true };
  const client = { platform: 'web' };
  const a = reportBody({ kind: 'bug', text: ' x ', contact: '', task: null, parts, client, screenshot: null });
  assert.deepEqual(a.include, { system: true, errors: true, steps: false, screenshot: false });
  assert.equal(a.text, 'x');
  assert.equal('screenshot' in a, false);
  assert.equal('contact' in a, false);
  const b = reportBody({ kind: 'idea', text: 'y', contact: ' a@example.com ', task: 't1', parts: { ...parts, screenshot: false }, client, screenshot: 'data:image/jpeg;base64,AA', offer: 'br_1', source: 'crash' });
  assert.equal(b.task, 't1');
  assert.equal(b.contact, 'a@example.com');
  assert.equal(b.include.screenshot, false);
  assert.equal('screenshot' in b, false);
  assert.equal(b.offer, 'br_1');
  assert.equal(b.source, 'crash');
});

test('canSend, dataUrlBytes, statusText', () => {
  assert.equal(canSend('  ', null, null), false);
  assert.equal(canSend('', 't', null), true);
  assert.equal(canSend('', null, 'br'), true);
  assert.equal(canSend('', null, null, true), true);
  assert.equal(dataUrlBytes('data:image/png;base64,AAAA'), 3);
  assert.match(statusText('sent'), /Sent/);
  assert.equal(statusText('github'), 'Taken to GitHub');
  assert.match(statusText('kept'), /Kept/);
});

