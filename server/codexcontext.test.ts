import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codexRewindPoint, compactCodexThread, compactRequest, forkCodexThread, lastCodexTurn, readCodexContext, revertCodexThread } from './codexcontext.ts';

function appServer() {
  const script = `
    const lines = require('node:readline').createInterface({ input: process.stdin });
    const reply = (value) => console.log(JSON.stringify(value));
    const usage = (threadId, totalTokens) => reply({
      method: 'thread/tokenUsage/updated',
      params: { threadId, tokenUsage: { last: { totalTokens }, modelContextWindow: 100 } },
    });
    lines.on('line', (line) => {
      const { id, method, params } = JSON.parse(line);
      if (method === 'thread/turns/list') {
        return reply({ id, result: { data: [{ id: 'previous', status: 'completed' }] } });
      }
      if (method === 'thread/revert') {
        return params.beforeTurnId === 'previous'
          ? reply({ id, result: { thread: { id: params.threadId } } })
          : reply({ id, error: { code: -32602 } });
      }
      if (method === 'thread/fork') {
        const forked = params.threadId === 'thread' && params.lastTurnId === 'previous';
        return reply({ id, result: { thread: { id: forked ? 'new-thread' : params.threadId } } });
      }
      if (id) reply({ id, result: {} });
      if (method === 'thread/resume') {
        usage('different-thread', 99);
        usage(params.threadId, 73);
      }
      if (method === 'thread/compact/start') {
        const { threadId } = params;
        reply({ method: 'turn/started', params: { threadId, turn: { id: 'compact' } } });
        usage(threadId, 14);
        reply({ method: 'turn/completed', params: { threadId, turn: { id: 'compact', status: 'completed' } } });
      }
    });
  `;
  return spawn(process.execPath, ['-e', script], { stdio: 'pipe' });
}

test('reads the saved context for the requested Codex thread', async () => {
  assert.deepEqual(await readCodexContext(appServer(), 'thread'), { used: 73, capacity: 100 });
});

test('waits for the compact turn and reports its context instead of the resumed context', async () => {
  assert.deepEqual(await compactCodexThread(appServer(), 'thread', new AbortController().signal), {
    usage: { used: 14, capacity: 100 },
  });
});

test('cancels a compact request without waiting for the engine', async () => {
  const controller = new AbortController();
  const result = compactCodexThread(appServer(), 'thread', controller.signal);
  controller.abort();
  assert.equal(await result, undefined);
});

test('uses the completed Codex turn as the inclusive native fork boundary', async () => {
  const turn = (await lastCodexTurn(appServer(), 'thread'))?.id;
  assert.equal(turn, 'previous');
  assert.equal(await forkCodexThread(appServer(), 'thread', turn), 'new-thread');
  assert.equal(await forkCodexThread(appServer(), 'thread', 'unknown'), undefined);
});

test('rewinds only when Codex confirms the native history replacement', async () => {
  assert.equal(await revertCodexThread(appServer(), 'thread', 'previous'), true);
  assert.equal(await revertCodexThread(appServer(), 'thread', 'unknown'), false);
});

test('/compact with or without instructions is a compaction; other text stays a message', () => {
  assert.deepEqual(compactRequest('/compact'), { instructions: '' });
  assert.deepEqual(compactRequest('  /compact  '), { instructions: '' });
  assert.deepEqual(compactRequest('/compact keep the API decisions'), { instructions: 'keep the API decisions' });
  assert.deepEqual(compactRequest('/compact\nkeep the plan\nand the open PRs'), { instructions: 'keep the plan\nand the open PRs' });
  assert.equal(compactRequest('/compacting is slow'), null);
  assert.equal(compactRequest('please /compact'), null);
  assert.equal(compactRequest('/clear'), null);
});

/** An app server that keeps a thread of real turns and replaces its history on thread/revert, as Codex 0.174 does. */
function threadServer(turns: string[]) {
  const script = `
    const lines = require('node:readline').createInterface({ input: process.stdin });
    const reply = (value) => console.log(JSON.stringify(value));
    let turns = ${JSON.stringify(turns)};
    lines.on('line', (line) => {
      const { id, method, params } = JSON.parse(line);
      if (method === 'thread/revert') {
        const at = turns.indexOf(params.beforeTurnId);
        if (at < 0) return reply({ id, error: { code: -32602 } });
        turns = turns.slice(0, at);
        return reply({ id, result: { thread: { id: params.threadId, turns } } });
      }
      if (id) reply({ id, result: {} });
    });
  `;
  const child = spawn(process.execPath, ['-e', script], { stdio: 'pipe' });
  return child;
}

async function revertAndCount(turns: string[], beforeTurnId: string) {
  const child = threadServer(turns);
  let left: string[] | undefined;
  child.stdout.on('data', (d: Buffer) => {
    for (const line of d.toString().split('\n')) {
      try {
        const m = JSON.parse(line);
        if (m.id === 3 && m.result) left = m.result.thread.turns;
      } catch { /* partial line */ }
    }
  });
  const ok = await revertCodexThread(child, 'thread', beforeTurnId);
  return { ok, left };
}

test('a rewind to the first message empties the thread; to the last message removes only its turn', async () => {
  const turns = ['t1', 't2', 't3'];
  // Each message's position is its own turn (runCodex records the turn after the message as turnId).
  const first = codexRewindPoint({ threadId: 'thread', turnId: 't1' }, 'thread');
  const last = codexRewindPoint({ threadId: 'thread', parentId: 't2', turnId: 't3' }, 'thread');
  assert.deepEqual(first, { threadId: 'thread', beforeTurnId: 't1' });
  assert.deepEqual(last, { threadId: 'thread', beforeTurnId: 't3' });
  assert.deepEqual(await revertAndCount(turns, first!.beforeTurnId), { ok: true, left: [] });
  assert.deepEqual(await revertAndCount(turns, last!.beforeTurnId), { ok: true, left: ['t1', 't2'] });
  assert.deepEqual(await revertAndCount(turns, 't2'), { ok: true, left: ['t1'] });
});

test('no rewind point without a recorded turn or on an older thread of the task', () => {
  assert.equal(codexRewindPoint(undefined, 'thread'), null);
  assert.equal(codexRewindPoint({ threadId: 'thread' }, 'thread'), null);
  assert.equal(codexRewindPoint({ threadId: 'old-thread', turnId: 't1' }, 'thread'), null);
  assert.equal(codexRewindPoint({ threadId: 'thread', turnId: 't1' }, null), null);
});
