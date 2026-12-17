// A reminder the agent of the person's messenger chat sets (channels.ts; "remind me at 5 to call mom": task_action
// remind with a text) when the chat has a routine. The chat is then a workflow task, so the reminder waits in a chat of
// its own (splitReminder) and the chat keeps its runs and stays out of Later. When it is due, the follow-up goes back
// into the messenger chat (fireReminders, Task.remindThen.toChat): only the chat's answers reach the messenger (#4212).
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chatremind-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const ch = await import('./channels.ts');
const { taskdeskTools } = await import('./tools.ts');
const { fireReminders } = await import('./runner.ts');
const { until } = await import('./testuntil.ts');
// Last of the exit handlers: the modules above write their files at exit first.
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

// A messenger that records what it sends (as in channels.test.ts).
const sent: string[] = [];
ch.registerChannel({
  id: 'telegram',
  label: 'Fake',
  available: () => true,
  live: () => true,
  linked: () => true,
  format: (md) => md,
  maxLen: 4000,
  async send(_p, msg) {
    sent.push(msg.parts.join(''));
  },
});
ch.startChannels();
fs.mkdirSync(path.join(data, 'assistant'), { recursive: true });
const makeChat = (channel?: 'whatsapp') => {
  const t = store.createTask({ prompt: 'hi', cwd: dir, model: 'x', title: 'Personal Assistant', ...(channel ? { channel } : {}) });
  store.updateTask(t.id, { status: 'input', pending: null });
  return t;
};
const useChat = (taskId: string | null) => fs.writeFileSync(path.join(data, 'assistant', 'local.json'), JSON.stringify({ taskId, via: 'telegram' }));
const tool = (taskId: string, name: string) => taskdeskTools(taskId, () => ({ ask: null, done: null }) as never).find((t) => t.name === name)!;
const answer = (r: { content: { text?: string }[] }) => r.content.map((c) => c.text ?? '').join('');
/** A chat with the morning briefing it offers on its first message (unless it has it), and a reminder its agent set
 *  for in 3 h. */
async function remindWithRoutine(taskId: string) {
  if (!store.getTask(taskId)!.workflow?.jobs?.length) {
    const s = await tool(taskId, 'schedule').handler({ cron: '0 8 * * *', prompt: 'Morning briefing: calendar, mails, to-dos.' });
    assert.notEqual(s.isError, true, JSON.stringify(s));
  }
  const at = Date.now() + 3 * 3600_000 + store.listTasks().length;
  const r = await tool(taskId, 'task_action').handler({ action: 'remind', until: at, text: 'Remind the person to call mom.' });
  assert.notEqual(r.isError, true, JSON.stringify(r));
  const split = store.listTasks().find((t) => t.parentTaskId === taskId && t.remindAt === at)!;
  assert.ok(split, 'the reminder waits in a chat of its own');
  return { at, split, said: answer(r as never) };
}
// Each test starts with no reminder waiting (one a failing test left behind would fire in the next one).
beforeEach(() => {
  for (const t of store.listTasks()) if (t.remindAt) store.updateTask(t.id, { remindAt: null });
});
/** fireReminders with a stand-in for sending: who gets what. */
const fire = (at: number) => {
  const got: { taskId: string; text: string; by: string }[] = [];
  fireReminders(at, (async (taskId: string, text: string, _mode: string, by: string) => void got.push({ taskId, text, by })) as never);
  return got;
};

test('a reminder set in the messenger chat with a routine goes back into the chat when it is due, and its answer reaches the messenger', async () => {
  const chat = makeChat('whatsapp');
  useChat(chat.id);
  assert.equal(ch.isChatTask(store.getTask(chat.id)), true);
  const { at, split, said } = await remindWithRoutine(chat.id);
  assert.match(said, /comes back to this chat/, 'the agent hears where the reminder goes');
  // While it waits, the chat keeps its runs and stays where it is (not in Later).
  assert.equal(store.getTask(chat.id)!.remindAt ?? null, null);
  assert.equal(store.getTask(split.id)!.status, 'input');

  assert.deepEqual(fire(at - 1000), [], 'not before it is due');
  const got = fire(at);
  assert.deepEqual(got.map((g) => g.taskId), [chat.id], 'the follow-up goes to the chat, not to the split-off chat');
  assert.match(got[0].text, /^\[The reminder .+ set on this chat is due\.\]\nRemind the person to call mom\.$/);
  assert.equal(got[0].by, 'system');
  // The split-off chat never starts: it is put away, with a link to the chat.
  const after = store.getTask(split.id)!;
  assert.equal(after.status, 'archived');
  assert.equal(after.remindAt ?? null, null);
  assert.equal(after.sessionId ?? null, null);
  assert.ok(store.getEvents(split.id).some((e) => e.kind === 'activity' && e.text === 'Reminder: went back to the chat' && e.ref?.id === chat.id));
  assert.deepEqual(fire(at + 60_000), [], 'once');

  sent.length = 0;
  store.addEvent(chat.id, { kind: 'assistant', text: 'Time to call mom!' } as never);
  await until('the messenger sends the answer', () => sent.length > 0, 2000);
  assert.deepEqual(sent, ['Time to call mom!']);
});

test("during a fresh scheduled run of the chat the reminder waits for the run's end", async () => {
  const chat = makeChat('whatsapp');
  useChat(chat.id);
  const { at } = await remindWithRoutine(chat.id);
  // The morning briefing runs in its own session: its text stays in the app, so the reminder must not land in it.
  store.updateTask(chat.id, { freshRun: { jobId: store.getTask(chat.id)!.workflow!.jobs[0].id, sessionId: null, lastUuid: null, startedAt: Date.now() } });
  assert.deepEqual(fire(at), [], 'it waits');
  store.updateTask(chat.id, { freshRun: null });
  assert.deepEqual(fire(at + 30_000).map((g) => g.taskId), [chat.id], 'then it goes to the chat');
});

test('the chat after "new" gets it; with no chat at all the split-off chat starts as before', async () => {
  const old = makeChat('whatsapp');
  useChat(old.id);
  const first = await remindWithRoutine(old.id);
  const second = await remindWithRoutine(old.id);
  // "new" on the messenger: the next message starts a fresh chat task.
  const fresh = makeChat('whatsapp');
  useChat(fresh.id);
  assert.deepEqual(fire(first.at).map((g) => g.taskId), [fresh.id], 'the person\'s chat now');
  useChat(null);
  const got = fire(second.at);
  assert.deepEqual(got.map((g) => g.taskId), [second.split.id], 'no chat: the split-off chat starts with its own first message');
  assert.ok(got[0].text.endsWith(`set on this chat is due.]\n${second.split.prompt}`), got[0].text);
});

test('a scheduled chat that is not a messenger chat still starts its split-off chat when it is due', async () => {
  const plain = makeChat();
  useChat(null);
  const { at, split, said } = await remindWithRoutine(plain.id);
  assert.match(said, /starts on its own when it is due/);
  assert.equal(store.getTask(split.id)!.remindThen?.toChat, undefined);
  const got = fire(at);
  assert.deepEqual(got.map((g) => g.taskId), [split.id]);
  assert.ok(got[0].text.endsWith(split.prompt));
});

test('a messenger chat without a routine keeps the reminder itself, and its answer reaches the messenger as before', async () => {
  const chat = makeChat('whatsapp');
  useChat(chat.id);
  const at = Date.now() + 3 * 3600_000;
  assert.notEqual((await tool(chat.id, 'task_action').handler({ action: 'remind', until: at, text: 'Remind the person to call mom.' })).isError, true);
  assert.equal(store.getTask(chat.id)!.remindAt, at);
  assert.deepEqual(fire(at).map((g) => g.taskId), [chat.id]);
  sent.length = 0;
  store.addEvent(chat.id, { kind: 'assistant', text: 'Time to call mom!' } as never);
  await until('the messenger sends the answer', () => sent.length > 0, 2000);
  assert.deepEqual(sent, ['Time to call mom!']);
});

// The runner keeps timers of its own.
test('exit', () => {
  setTimeout(() => process.exit(0), 100);
});
