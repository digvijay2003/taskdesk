// clipboard_set in the window (web/clipboard.ts): which window acts and how, the window's id, the toast's line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipAction, clipLine, clipWritten, hereDue, windowClient, HERE_EVERY } from './clipboard.ts';

test('clipAction: only the window the server picked acts; the desktop app writes, a browser offers Copy', () => {
  const m = { id: 'c1', text: 'hello', client: 'me' };
  assert.equal(clipAction(m, 'me', true), 'write');
  assert.equal(clipAction(m, 'me', false), 'offer');
  assert.equal(clipAction(m, 'other', true), 'ignore');
  assert.equal(clipAction({ id: 'c1', text: 'hello' }, 'me', true), 'offer', 'a clip for no window in particular is offered, never written unasked');
  assert.equal(clipAction({ id: 'c1', text: '', client: 'me' }, 'me', true), 'ignore');
  assert.equal(clipAction({ id: '', text: 'x', client: 'me' }, 'me', true), 'ignore');
});

test('windowClient: one id per window, kept across reloads of that window', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const a = windowClient(store, () => 'id-1');
  assert.equal(a, 'id-1');
  assert.equal(windowClient(store, () => 'id-2'), 'id-1');
  assert.equal(windowClient(null, () => 'id-3'), 'id-3');
  const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => {} };
  assert.equal(windowClient(broken, () => 'id-4'), 'id-4');
});

test('hereDue: a used window tells the server at most every 15 s', () => {
  assert.equal(hereDue(0, Date.now()), true, 'the first use');
  assert.equal(hereDue(1000, 1000 + HERE_EVERY - 1), false);
  assert.equal(hereDue(1000, 1000 + HERE_EVERY), true);
});

test('clipLine: the note, else the first line, cut', () => {
  assert.equal(clipLine({ text: 'whatever', note: ' Reply to Anna ' }), 'Reply to Anna');
  assert.equal(clipLine({ text: 'git push\nsecond' }), 'git push');
  assert.equal(clipLine({ text: 'x'.repeat(60) }), `${'x'.repeat(39)}…`);
});

test('clipboard toast text clips without splitting a character', () => {
  const first = 'x'.repeat(38);
  const note = 'n'.repeat(79);
  assert.equal(clipLine({ text: first + '🚀 tail' }), first + '…');
  assert.equal(clipLine({ text: 'copied', note: note + '🚀' }), note);
});

test('clipWritten: only a write the browser took counts as copied', async () => {
  let written = '';
  assert.equal(await clipWritten({ writeText: async (t: string) => { written = t; } }, 'the prompt'), true);
  assert.equal(written, 'the prompt');
  // Chrome rejects a page without clipboard permission (NotAllowedError): the button must not read "Copied".
  assert.equal(await clipWritten({ writeText: async () => { throw new Error('NotAllowedError'); } }, 'the prompt'), false);
  assert.equal(await clipWritten(undefined, 'the prompt'), false);
});
