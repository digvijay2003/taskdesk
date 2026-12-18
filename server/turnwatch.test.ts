// The silence watchdog's rule (turnwatch.ts): when a running turn counts as stalled, for every engine alike.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STALLED, stalledFor, stalledText, turnActivity } from './turnwatch.ts';
import type { ChatEvent } from './store.ts';

const MIN = 60_000;
const ev = (at: number, e: Record<string, unknown>) => ({ id: `e${at}`, at, ...e }) as unknown as ChatEvent;
const o = { silenceMs: 30 * MIN, toolSilenceMs: 180 * MIN };

test('a turn with recent output is not stalled; 30 min of nothing is', () => {
  const events = [ev(0, { kind: 'user', text: 'go' }), ev(5 * MIN, { kind: 'assistant', text: 'working' })];
  assert.equal(stalledFor(events, { ...o, since: 0, now: 20 * MIN }), null);
  assert.equal(stalledFor(events, { ...o, since: 0, now: 35 * MIN }), 30 * MIN);
});

test('an open tool call gets the longer limit; a finished one does not', () => {
  const running = [ev(0, { kind: 'tool', name: 'Bash', summary: 'pnpm test', input: '{}', status: 'running' })];
  assert.equal(stalledFor(running, { ...o, since: 0, now: 2 * 60 * MIN }), null);
  assert.equal(stalledFor(running, { ...o, since: 0, now: 3 * 60 * MIN }), 3 * 60 * MIN);
  // Claude Code's tool events carry no status: open until a result comes.
  const claude = [ev(0, { kind: 'tool', name: 'Bash', summary: 'sleep', input: '{}' })];
  assert.equal(turnActivity(claude, 0).open, true);
  const done = [ev(0, { kind: 'tool', name: 'Bash', summary: 'ls', input: '{}', status: 'completed', result: 'a' })];
  assert.equal(stalledFor(done, { ...o, since: 0, now: 31 * MIN }), 31 * MIN);
});

test('a plan item or thought left "running" does not hold the turn open (the Antigravity case)', () => {
  const events = [
    ev(0, { kind: 'tool', name: 'TodoWrite', summary: '5/5 done', input: '{}', status: 'running', quiet: true }),
    ev(1, { kind: 'tool', name: 'Thinking', summary: 'Thought', input: '{}', status: 'running' }),
    ev(2, { kind: 'tool', name: 'mcp__taskdesk__ui', summary: 'open preview', input: '{}', status: 'completed' }),
  ];
  assert.equal(turnActivity(events, 0).open, false);
  assert.ok(stalledFor(events, { ...o, since: 0, now: 40 * MIN }));
});

test('notes of other chats and status rows are no sign of life; the engine\'s own last message is', () => {
  const events = [ev(0, { kind: 'assistant', text: 'x' }), ev(25 * MIN, { kind: 'activity', text: 'Changes the same files' }), ev(26 * MIN, { kind: 'status', text: 'note' })];
  assert.equal(stalledFor(events, { ...o, since: 0, now: 31 * MIN }), 31 * MIN);
  assert.equal(stalledFor(events, { ...o, since: 0, now: 31 * MIN, lastMsgAt: 20 * MIN }), null);
});

test('only this turn counts: events before its start are not read, and the clock starts at the turn\'s start', () => {
  const events = [ev(0, { kind: 'tool', name: 'Bash', summary: 'old', input: '{}', status: 'running' }), ev(100 * MIN, { kind: 'user', text: 'new turn' })];
  assert.deepEqual(turnActivity(events, 100 * MIN), { lastAt: 100 * MIN, open: false });
  assert.equal(stalledFor(events, { ...o, since: 100 * MIN, now: 110 * MIN }), null);
});

test('hidden (rewound) events do not count', () => {
  const events = [ev(0, { kind: 'assistant', text: 'a' }), ev(20 * MIN, { kind: 'assistant', text: 'b', hidden: 'rewound' })];
  assert.equal(stalledFor(events, { ...o, since: 0, now: 31 * MIN }), 31 * MIN);
});

test('0 turns the watchdog off', () => {
  assert.equal(stalledFor([], { since: 0, now: 1e12, silenceMs: 0 }), null);
});

test('the error text names the engine and is retried as a crash', () => {
  const t = stalledText('Google Antigravity', 31 * MIN);
  assert.equal(t, 'Google Antigravity stopped answering: nothing came from it for 31 minutes, so Dreamshift ended the turn');
  assert.match(t, STALLED);
  assert.match(stalledText('Codex', 30_000), /for 1 minute,/);
});
