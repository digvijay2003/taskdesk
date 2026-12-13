import { test } from 'node:test';
import assert from 'node:assert/strict';
import { streamedLine } from './streamed.ts';

test('a turn without streamed output says so', () => {
  assert.equal(streamedLine('t1', {}), '[t1] streamed: 0 event(s), 0 text piece(s), 0 char(s)');
});

test('a reattached session is marked', () => {
  assert.equal(
    streamedLine('t2', { streamed: { events: 40, pieces: 31, chars: 1502 }, reattached: true }),
    '[t2] streamed: 40 event(s), 31 text piece(s), 1502 char(s) (reattached session)',
  );
});
