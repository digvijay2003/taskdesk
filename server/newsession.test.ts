// A new session hears the conversation before it: the task's goal is never cut away, and a task whose first turn never
// ran (no account was free) still gets its first message when it moves to another provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-newsession-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
delete process.env.CLAUDE_CONFIG_DIR; // the session files are in HOME/.claude
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_MOBILE = '0';

const store = await import('./store.ts');
const { rewind, transcript, unseenConversation } = await import('./runner.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const task = (title: string) => store.createTask({ prompt: title, cwd: dir, model: 'opus', title });

test('a long transcript keeps the newest part and the first message of the person', () => {
  const t = task('Long');
  store.addEvent(t.id, { kind: 'user', text: 'GOAL: fix the merge cards. It makes no sense to merge these two sessions.', by: 'person', mode: 'continue' });
  for (let i = 0; i < 200; i++) store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: `step ${i} ${'x'.repeat(80)}`, input: '' });
  store.addEvent(t.id, { kind: 'assistant', text: 'NEWEST' });
  const out = transcript(t.id, 4000);
  assert.ok(out.length <= 4100, `short: ${out.length}`);
  assert.ok(out.includes('It makes no sense to merge these two sessions.'), 'the goal stays whole');
  assert.ok(out.endsWith('[agent] NEWEST'));
  assert.match(out, /\n…\n/);
  // Short enough: as it was.
  assert.ok(!transcript(t.id, 1_000_000).includes('…'));
});

test('a long transcript after a compaction keeps the summary, also with a message of the person after it', () => {
  const t = task('Compacted');
  store.addEvent(t.id, { kind: 'user', text: 'GOAL: move the shop to the new payment API.', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'compact', before: 160000, after: 9000, trigger: 'auto', summary: 'The goal is the payment API. Never touch the live keys.' });
  store.addEvent(t.id, { kind: 'user', text: 'ok go on', by: 'person', mode: 'continue' });
  for (let i = 0; i < 200; i++) store.addEvent(t.id, { kind: 'tool', name: 'Bash', summary: `step ${i} ${'x'.repeat(80)}`, input: '' });
  store.addEvent(t.id, { kind: 'assistant', text: 'NEWEST' });
  const out = transcript(t.id, 4000);
  assert.ok(out.length <= 4100, `short: ${out.length}`);
  assert.ok(out.startsWith('[Conversation summary before compaction]\nThe goal is the payment API. Never touch the live keys.\n…\n'), out.slice(0, 200));
  assert.ok(out.endsWith('[agent] NEWEST'));
});

test('a first turn that never ran: the next turn on another provider hears the first message', () => {
  const t = task('Never ran');
  const first = store.addEvent(t.id, { kind: 'user', text: 'Please analyze the merge feature.', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'status', text: 'No Claude account is usable right now.' });
  const sw = store.addEvent(t.id, { kind: 'user', text: 'Tim moved this task to Antigravity after the usage limit. Continue where you stopped.', by: 'system', mode: 'continue' });
  const before = unseenConversation(t.id, [sw.id], 'Tim moved this task to Antigravity after the usage limit. Continue where you stopped.');
  assert.match(before, /Please analyze the merge feature\./);
  assert.ok(!before.includes('Continue where you stopped'), "the turn's own message is not repeated");
  // A normal first turn: nothing before it.
  const u = task('First');
  const ev = store.addEvent(u.id, { kind: 'user', text: 'Do it.', by: 'person', mode: 'continue' });
  assert.equal(unseenConversation(u.id, [ev.id], 'Do it.'), '');
  // Its text sent without the event id (a reminder's first message): still nothing.
  assert.equal(unseenConversation(u.id, [], 'Do it.'), '');
  // Rewound to the start: the hidden events are gone for the new session too.
  store.patchEvent(t.id, first.id, { hidden: true });
  assert.equal(unseenConversation(t.id, [sw.id], 'Continue'), '');
});

test('after /clear a new session hears nothing from before it', async () => {
  const t = task('Cleared');
  store.updateTask(t.id, { sessionId: 'old' });
  store.addEvent(t.id, { kind: 'user', text: 'Plan the PARSNIP launch', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'assistant', text: 'Okay.' });
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/clear`, {})).status, 200);
  const next = store.addEvent(t.id, { kind: 'user', text: 'What is 2 + 2?', by: 'person', mode: 'continue' });
  assert.equal(unseenConversation(t.id, [next.id], 'What is 2 + 2?'), '');
});

test('/clear after a rewind reset the session: the next session hears nothing from before it', async () => {
  const t = task('Rewound');
  store.addEvent(t.id, { kind: 'user', text: 'Plan the PARSNIP launch', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'assistant', text: 'Okay.' });
  // What a rewind leaves on an engine without native checkpoints (runner.ts doRewind).
  store.updateTask(t.id, { sessionId: null, sessionProvider: null, lostSession: true });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/clear`, {});
  assert.notEqual((r.body as { already?: boolean }).already, true, 'the app says "This chat has no conversation yet."');
  assert.ok(!store.getTask(t.id)!.lostSession, 'the next turn hands the conversation over as a lost session');
  const next = store.addEvent(t.id, { kind: 'user', text: 'What is 2 + 2?', by: 'person', mode: 'continue' });
  assert.equal(unseenConversation(t.id, [next.id], 'What is 2 + 2?'), '');
});

test('a fork without a session copy hands the conversation over once', async () => {
  // No session to copy (a shared server, another place, Antigravity, ACP agents, a loop session after a compaction):
  // the fork's first turn starts a new session, and only runTurn's new-session handover gives it the conversation.
  const t = store.createTask({ prompt: 'Plan the PARSNIP launch', cwd: dir, model: 'opus', title: `${'a'.repeat(82)}📅Launch` });
  store.addEvent(t.id, { kind: 'user', text: 'Plan the PARSNIP launch', by: 'person', mode: 'continue' });
  store.addEvent(t.id, { kind: 'assistant', text: 'Here is the PARSNIP plan.' });
  const at = store.addEvent(t.id, { kind: 'user', text: 'Now the budget', by: 'person', mode: 'continue' });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/fork`, { eventId: at.id });
  assert.equal(r.status, 200);
  const fork = (r.body as { newTaskId: string }).newTaskId;
  const f = store.getTask(fork)!;
  assert.equal(f.title, `${'a'.repeat(82)} (fork)`);
  assert.equal(f.sessionId ?? null, null, 'no session copy');
  const next = store.addEvent(fork, { kind: 'user', text: 'Now the budget, in euros', by: 'person', mode: 'continue' });
  const copies = [...(f.notes ?? []), unseenConversation(fork, [next.id], 'Now the budget, in euros')].filter((x) => x.includes('Here is the PARSNIP plan.')).length;
  assert.equal(copies, 1, `the conversation goes ${copies} times into the fork's first message`);
});

test('a fork keeps the reasoning, Automatic and context window picked for the chat', async () => {
  const t = store.createTask({ prompt: 'Plan the launch', cwd: dir, model: 'opus' });
  const picked = { traits: { effort: 'max' }, route: { pick: 'opus' as const, mode: 'quality' as const }, contextWindow: 1_000_000 };
  store.updateTask(t.id, picked);
  const at = store.addEvent(t.id, { kind: 'user', text: 'Now the budget', by: 'person', mode: 'continue' });
  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/fork`, { eventId: at.id });
  const { traits, route, contextWindow } = store.getTask((r.body as { newTaskId: string }).newTaskId)!;
  assert.deepEqual({ traits, route, contextWindow }, picked);
});

test('rewind and fork at the second of two messages sent as one go back to before the first', async () => {
  // Send now on the second of two queued messages: Claude Code got both as one entry, so both rows have its uuid and
  // its session has no point between them.
  const work = fs.realpathSync(dir);
  const sid = 'b9d4f1e2-0c3a-4e5b-8f6d-7a1b2c3d4e5f';
  const entry = (type: string, uuid: string, parentUuid: string | null, content: unknown) => ({ type, uuid, parentUuid, sessionId: sid, cwd: work, isSidechain: false, timestamp: new Date().toISOString(), message: { role: type, content } });
  const projects = path.join(dir, '.claude', 'projects', work.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(projects, { recursive: true });
  const lines = [
    entry('user', 'u1', null, 'Plan the launch'),
    entry('assistant', 'a1', 'u1', [{ type: 'text', text: 'Okay.' }]),
    entry('user', 'u2', 'a1', 'Add a budget\n\nIn euros'),
    entry('assistant', 'a2', 'u2', [{ type: 'text', text: 'Done.' }]),
  ];
  fs.writeFileSync(path.join(projects, `${sid}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const t = store.createTask({ prompt: 'Plan the launch', cwd: work, model: 'opus' });
  store.updateTask(t.id, { sessionId: sid, sessionProvider: 'claude' });
  const said = (text: string, uuid: string, parentUuid: string | null) => {
    const ev = store.addEvent(t.id, { kind: 'user', text, by: 'person', mode: 'continue' });
    store.patchEvent(t.id, ev.id, { uuid, parentUuid, sessionId: sid });
    return ev;
  };
  said('Plan the launch', 'u1', null);
  store.addEvent(t.id, { kind: 'assistant', text: 'Okay.' });
  said('Add a budget', 'u2', 'a1');
  const at = said('In euros', 'u2', 'a1');
  store.addEvent(t.id, { kind: 'assistant', text: 'Done.' });
  const shown = (id: string) => store.getEvents(id).filter((e) => e.kind === 'user' && !e.hidden).map((e) => (e as { text: string }).text);

  const r = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/fork`, { eventId: at.id });
  const fork = store.getTask((r.body as { newTaskId: string }).newTaskId)!;
  assert.ok(fork.sessionId, 'the session was copied');
  assert.deepEqual(shown(fork.id), ['Plan the launch'], 'the fork shows no message its session does not hold');
  assert.equal((r.body as { text: string }).text, 'Add a budget\n\nIn euros', "both messages go into the fork's reply box");

  const back = await rewind(t.id, at.id, { code: false, conversation: true });
  assert.deepEqual(shown(t.id), ['Plan the launch']);
  assert.equal(back.text, 'Add a budget\n\nIn euros', 'both messages go back into the reply box');
});
