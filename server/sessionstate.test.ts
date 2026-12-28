// The session state model (sessionstate.ts): its moves, its answers to the runner, and each engine's adapter with the
// shapes the engines really send (Codex app-server lines of fixtures/codex-appserver, Claude Agent SDK messages of
// sdk.d.ts; the ACP adapter inside Acp is tested in antigravity.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SessionState, acpAskKind, canCancel, canSendPrompt, canSteer, claudeSessionEvents, codexSessionEvents, initialSession, nextSession, stateOf, steerDecision, type Session, type SessionEvent } from './sessionstate.ts';

const run = (events: SessionEvent[], from: Session = initialSession()) => events.reduce(nextSession, from);

test('a turn: idle → prompting → awaiting an answer → prompting → idle', () => {
  let s = initialSession();
  assert.equal(stateOf(s), 'idle');
  assert.ok(canSendPrompt(s));
  assert.equal(steerDecision(s), 'next-turn');
  s = nextSession(s, { type: 'prompt' });
  assert.equal(stateOf(s), 'prompting');
  assert.ok(canSteer(s) && canCancel(s) && !canSendPrompt(s));
  s = nextSession(s, { type: 'ask', id: 1, kind: 'permission' });
  assert.equal(stateOf(s), 'awaitingPermission');
  assert.equal(steerDecision(s), 'hold');
  assert.ok(canCancel(s));
  s = nextSession(s, { type: 'ask', id: 2, kind: 'question' });
  assert.equal(stateOf(s), 'awaitingPermission', 'a permission names the state while both wait');
  s = nextSession(s, { type: 'answered', id: 1 });
  assert.equal(stateOf(s), 'awaitingQuestion');
  assert.equal(steerDecision(s), 'hold');
  s = nextSession(s, { type: 'answered', id: 2 });
  assert.equal(steerDecision(s), 'steer');
  s = nextSession(s, { type: 'turnEnd' });
  assert.equal(stateOf(s), 'idle');
});

test('not steerable, compacting, cancelling and ended send a message to the next turn', () => {
  const prompting = run([{ type: 'prompt' }]);
  const notSteerable = nextSession(prompting, { type: 'notSteerable' });
  assert.equal(stateOf(notSteerable), 'prompting');
  assert.equal(steerDecision(notSteerable), 'next-turn');
  // Even while it waits for an answer: no steer goes into this turn at all.
  assert.equal(steerDecision(nextSession(notSteerable, { type: 'ask', id: 'a', kind: 'permission' })), 'next-turn');
  // The next turn may take steers again.
  assert.ok(canSteer(run([{ type: 'turnEnd' }, { type: 'prompt' }], notSteerable)));

  const compacting = nextSession(prompting, { type: 'compact' });
  assert.equal(stateOf(compacting), 'compacting');
  assert.equal(steerDecision(compacting), 'next-turn');
  assert.ok(canCancel(compacting));
  assert.equal(stateOf(nextSession(compacting, { type: 'compacted' })), 'prompting');

  const cancelling = nextSession(prompting, { type: 'cancel' });
  assert.equal(stateOf(cancelling), 'cancelling');
  assert.equal(steerDecision(cancelling), 'next-turn');
  assert.ok(!canCancel(cancelling));
  // A steer prompt after the cancel does not undo it; the turn's end does.
  assert.equal(stateOf(nextSession(cancelling, { type: 'prompt' })), 'cancelling');
  assert.equal(stateOf(nextSession(cancelling, { type: 'turnEnd' })), 'idle');

  const ended = nextSession(run([{ type: 'ask', id: 3, kind: 'question' }], prompting), { type: 'exit' });
  assert.equal(stateOf(ended), 'ended');
  for (const e of [{ type: 'prompt' }, { type: 'turnEnd' }, { type: 'ask', id: 4, kind: 'permission' }] as SessionEvent[]) assert.equal(nextSession(ended, e), ended, e.type);
});

test('moves outside the table change nothing', () => {
  const idle = initialSession();
  for (const e of [{ type: 'cancel' }, { type: 'compacted' }, { type: 'notSteerable' }, { type: 'answered', id: 9 }] as SessionEvent[]) assert.equal(nextSession(idle, e), idle, e.type);
  // A turn's end drops what it left open (an unanswered request died with it).
  const s = run([{ type: 'prompt' }, { type: 'ask', id: 1, kind: 'permission' }, { type: 'turnEnd' }]);
  assert.equal(s.asks.size, 0);
  assert.equal(stateOf(s), 'idle');
});

test('SessionState tells its listeners only on a change', () => {
  const st = new SessionState();
  const seen: string[] = [];
  const off = st.subscribe(() => seen.push(st.state));
  st.on({ type: 'prompt' });
  st.on({ type: 'prompt' }); // a steer: no change
  st.on({ type: 'ask', id: 'x', kind: 'question' });
  st.on({ type: 'answered', id: 'x' });
  off();
  st.on({ type: 'turnEnd' });
  assert.deepEqual(seen, ['prompting', 'awaitingQuestion', 'prompting']);
});

test('ACP: a permission request is a permission, every other request of the agent a question', () => {
  assert.equal(acpAskKind('session/request_permission'), 'permission');
  assert.equal(acpAskKind('elicitation/create'), 'question');
  assert.equal(acpAskKind('session/elicitation'), 'question');
});

const fixture = (name: string) =>
  fs
    .readFileSync(path.join(import.meta.dirname, 'fixtures/codex-appserver', `${name}.jsonl`), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));

test('Codex app-server: a recorded turn moves idle → prompting → idle; its retries change nothing', () => {
  for (const name of ['plain', 'signedout', 'multi']) {
    const st = new SessionState();
    const seen: string[] = [];
    st.subscribe(() => seen.push(st.state));
    for (const m of fixture(name)) for (const e of codexSessionEvents(m, 'id-1')) st.on(e);
    assert.equal(seen[0], 'prompting', name);
    assert.equal(st.state, 'idle', name);
  }
});

test('Codex app-server: thread/status/changed active flags and the server\'s requests', () => {
  const feed = (st: SessionState, m: Record<string, unknown>) => {
    for (const e of codexSessionEvents(m)) st.on(e);
  };
  const st = new SessionState();
  feed(st, { method: 'thread/status/changed', params: { threadId: 't', status: { type: 'active', activeFlags: [] } } });
  assert.equal(st.state, 'prompting');
  feed(st, { method: 'thread/status/changed', params: { threadId: 't', status: { type: 'active', activeFlags: ['waitingOnApproval'] } } });
  assert.equal(st.state, 'awaitingPermission');
  feed(st, { method: 'thread/status/changed', params: { threadId: 't', status: { type: 'active', activeFlags: ['waitingOnUserInput'] } } });
  assert.equal(st.state, 'awaitingQuestion');
  feed(st, { method: 'thread/status/changed', params: { threadId: 't', status: { type: 'active', activeFlags: [] } } });
  assert.equal(st.state, 'prompting');
  // A server request opens an ask under its id; the caller closes it with its answer.
  feed(st, { id: 7, method: 'item/commandExecution/requestApproval', params: { threadId: 't', turnId: 'u', itemId: 'c', command: 'ls' } });
  assert.equal(st.state, 'awaitingPermission');
  st.on({ type: 'answered', id: 'codex-7' });
  feed(st, { id: 8, method: 'item/tool/requestUserInput', params: { threadId: 't', turnId: 'u', itemId: 'q', questions: [] } });
  assert.equal(st.state, 'awaitingQuestion');
  st.on({ type: 'answered', id: 'codex-8' });
  // A token refresh is no question to the person.
  assert.deepEqual(codexSessionEvents({ id: 9, method: 'account/chatgptAuthTokens/refresh', params: {} }), []);
  feed(st, { method: 'thread/status/changed', params: { threadId: 't', status: { type: 'systemError' } } });
  assert.equal(st.state, 'idle');
  // Another thread (a subagent's) is not this session's.
  assert.deepEqual(codexSessionEvents({ method: 'turn/started', params: { threadId: 'other', turn: { id: 'x' } } }, 't'), []);
});

test('Claude Agent SDK: session_state_changed, the turn\'s messages, a compaction', () => {
  const st = new SessionState();
  const feed = (m: Record<string, unknown>) => {
    for (const e of claudeSessionEvents(m)) st.on(e);
  };
  feed({ type: 'system', subtype: 'session_state_changed', state: 'running', uuid: 'u1', session_id: 's' });
  assert.equal(st.state, 'prompting');
  feed({ type: 'system', subtype: 'session_state_changed', state: 'requires_action', uuid: 'u2', session_id: 's' });
  assert.equal(st.state, 'awaitingPermission');
  feed({ type: 'system', subtype: 'session_state_changed', state: 'running', uuid: 'u3', session_id: 's' });
  assert.equal(st.state, 'prompting');
  feed({ type: 'system', subtype: 'status', status: 'compacting', uuid: 'u4', session_id: 's' });
  assert.equal(st.state, 'compacting');
  feed({ type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 150000 }, uuid: 'u5', session_id: 's' });
  assert.equal(st.state, 'prompting');
  feed({ type: 'result', subtype: 'success', is_error: false, uuid: 'u6', session_id: 's' });
  assert.equal(st.state, 'idle');
  // Without session_state_changed (the CLI sends it only when asked to) the turn's own messages say it.
  feed({ type: 'assistant', message: { content: [] }, parent_tool_use_id: null, uuid: 'u7', session_id: 's' });
  assert.equal(st.state, 'prompting');
  feed({ type: 'system', subtype: 'session_state_changed', state: 'idle', uuid: 'u8', session_id: 's' });
  assert.equal(st.state, 'idle');
});
