import { test } from 'node:test';
import assert from 'node:assert/strict';
import { macFocusFilter } from './macfocus.ts';

test('calls that raise the window are answered without reaching Chrome', () => {
  assert.deepEqual(JSON.parse(macFocusFilter(JSON.stringify({ id: 4, method: 'Page.bringToFront', sessionId: 'S' })).reply!), { id: 4, result: {}, sessionId: 'S' });
  const r = macFocusFilter(JSON.stringify({ id: 5, method: 'Target.activateTarget', params: { targetId: 'T' } }));
  assert.equal(r.forward, undefined);
  assert.deepEqual(JSON.parse(r.reply!), { id: 5, result: {} });
});

test('new tabs open in the background', () => {
  const f = JSON.parse(macFocusFilter(JSON.stringify({ id: 6, method: 'Target.createTarget', params: { url: 'about:blank', background: false } })).forward!);
  assert.equal(f.params.background, true);
  assert.equal(f.params.focus, false);
  assert.equal(f.params.url, 'about:blank');
});

test('everything else passes unchanged', () => {
  const raw = JSON.stringify({ id: 7, method: 'Input.dispatchMouseEvent', params: { type: 'mousePressed' } });
  assert.equal(macFocusFilter(raw).forward, raw);
  assert.equal(macFocusFilter('not json').forward, 'not json');
});

test('the JSON null passes like anything else that is no call', () => {
  assert.equal(macFocusFilter('null').forward, 'null');
});
