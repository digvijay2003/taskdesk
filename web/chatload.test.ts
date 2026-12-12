import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chatLoadError, openChatToLoad, reloadOnReconnect } from './chatload.ts';

test('a failed chat load names the task and the reason', () => {
  assert.equal(chatLoadError('t1', 'The operation timed out.'), 'Chat t1 did not load: The operation timed out.');
});

test('after a reconnect the open chat and failed chats load again, not only loaded ones (#1322)', () => {
  // The open chat never loaded (its first load failed): it is not among the loaded ones but must load again.
  assert.deepEqual(reloadOnReconnect(['a', 'b'], 'c', ['c', 'd']), ['c', 'a', 'b', 'd']);
  assert.deepEqual(reloadOnReconnect(['a'], 'a', []), ['a']);
  assert.deepEqual(reloadOnReconnect([], null, []), []);
});

test('the open chat loads ahead only while the task list has its task', () => {
  const inList = (id: string) => ['a', 'b'].includes(id);
  assert.equal(openChatToLoad('a', inList), 'a');
  // Saved as the open task at the last start, deleted on another device since: "No such task", so no load.
  assert.equal(openChatToLoad('gone', inList), null);
  assert.equal(openChatToLoad(null, inList), null);
  assert.equal(openChatToLoad(undefined, inList), null);
});
