// Dreamshift's own loop puts a message into its session before the model is asked. When that call fails, the message waits
// for the next turn (#3033) and must not stay in the session too: the agent read it again with every try, and still
// read it after the person deleted it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-loopunread-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

/** What the model answers now: an HTTP error status, or 200. `usage`: whether it reports tokens. */
let status = 200;
/** The text of its error. */
let why = 'no';
let usage = true;
/** Calls that still work before `status` counts. */
let fine = 0;
/** While set, the model holds its answers until it settles: a Stop can come while it works. */
let hold: Promise<void> | null = null;
/** Steps the model was asked for: one is under way once this grows. */
let asked = 0;
/** The person's and Dreamshift's messages in the last request the model answered. */
let read = '';
/** What it answers with. */
let answer = 'ok';
const model = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', async () => {
    if (!q.url?.includes('chat/completions')) return void res.end('{"parameters": "num_ctx 200000"}');
    if (JSON.parse(body).tools) asked++;
    if (hold) await hold;
    if (res.destroyed) return;
    const j = JSON.parse(body) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const step = fine > 0 && !!j.tools;
    if (step) fine--;
    else if (status !== 200 && j.tools) return void res.writeHead(status).end(JSON.stringify({ error: { message: why } }));
    if (j.tools) read = j.messages.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
    const message = step ? { tool_calls: [{ id: 'c1', function: { name: 'Bash', arguments: '{"command": "true"}' } }] } : { content: answer };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], ...(usage ? { usage: { prompt_tokens: 9, completion_tokens: 1 } } : {}) }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { cancelQueued, isRunning, notRead, rewind, send, stop } = await import('./runner.ts');
// LM Studio: an OpenAI-compatible local server (Ollama runs on its own native API, ollamaloop.test.ts).
const p = providers.addProvider({ kind: 'lmstudio', name: 'Loop', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, models: ['mock'] });

after(() => void model.close());

const times = (text: string) => read.split(text).length - 1;
/** A chat that had one good turn, then `say` while the model answers `code`. */
async function failed(code: number, say = 'delete the old logs') {
  const { id } = store.createTask({ prompt: 'hello', cwd: dir, model: 'mock', provider: p.id });
  const settled = () => until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  const tell = async (text: string) => {
    await send(id, text, 'wait', 'person');
    await settled();
  };
  status = 200;
  await tell('hello');
  status = code;
  await tell(say);
  const ev = store.getEvents(id).find((e) => e.kind === 'user' && e.text === say)!;
  return { id, tell, ev, queued: () => !!(store.getEvents(id).find((e) => e.id === ev.id) as { queued?: boolean }).queued };
}

test('a message the model never answered reaches it once, however often the turn failed', async () => {
  const c = await failed(400);
  assert.equal(c.queued(), true);
  await c.tell('try again');
  await c.tell('and again');
  status = 200;
  await c.tell('now');
  assert.deepEqual([times('delete the old logs'), times('try again'), times('and again'), times('hello')], [1, 1, 1, 1]);
  assert.equal(c.queued(), false);
});

test('a waiting message the person deleted never reaches the agent', async () => {
  const c = await failed(400);
  await cancelQueued(c.id, c.ev.id);
  status = 200;
  await c.tell('what is in this folder?');
  assert.deepEqual([times('delete the old logs'), times('what is in this folder?')], [0, 1]);
});

test('at a usage limit the message stays in the session and is not lost', async () => {
  const c = await failed(402);
  assert.equal(c.queued(), false);
  status = 200;
  await c.tell('go on');
  assert.equal(times('delete the old logs'), 1);
});

test('a model without token counts that answered has read the message', async () => {
  usage = false;
  fine = 0;
  const { id } = store.createTask({ prompt: 'x', cwd: dir, model: 'mock', provider: p.id });
  const tell = async (text: string) => {
    await send(id, text, 'wait', 'person');
    await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  };
  fine = 1; // one tool step, then the next call fails
  status = 400;
  await tell('delete the old logs');
  status = 200;
  await tell('go on');
  usage = true;
  assert.equal(times('delete the old logs'), 1);
});

test('a Stop before the model answered: the message waits as Queued, out of the session, and reaches the agent once', async () => {
  // The turn of 'check the size' carries the waiting message; the loop's session holds both before the model answers.
  const c = await failed(400);
  status = 200;
  let answer = () => {};
  hold = new Promise((r) => (answer = r));
  const before = asked;
  const turn = send(c.id, 'check the size', 'wait', 'person'); // it ends with the turn: not awaited before the Stop
  await until('the model works on it', () => asked > before && isRunning(c.id));
  stop(c.id);
  await turn;
  await until('the turn ends', () => !isRunning(c.id) && store.getTask(c.id)?.status === 'input');
  hold = null;
  answer();
  // As after an error: both wait in Task.unread, Queued (a Delete there keeps them from the agent), not in the session.
  const size = store.getEvents(c.id).find((e) => e.kind === 'user' && e.text === 'check the size') as { queued?: boolean };
  assert.deepEqual([c.queued(), !!size.queued], [true, true]);
  const file = path.join(process.env.TASKDESK_DATA!, 'loop', `${store.getTask(c.id)!.sessionId}.json`);
  assert.doesNotMatch(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', /check the size|delete the old logs/);
  await c.tell('what did you find');
  assert.deepEqual([times('delete the old logs'), times('check the size'), times('what did you find')], [1, 1, 1]);
  assert.deepEqual([c.queued(), !!size.queued], [false, false]);
});

test('a Stop while Ollama reports its context window leaves the prompt Queued and out of the session', async () => {
  const ollama = providers.addProvider({ kind: 'ollama', name: 'Ollama', baseUrl: p.baseUrl, models: ['mock'] });
  const { id } = store.createTask({ prompt: 'check the size', cwd: dir, model: 'mock', provider: ollama.id });
  // Stop before the lookup replies, while the loop has a session id but has not written the prompt.
  model.once('request', (req) => {
    assert.equal(req.url, '/api/show');
    stop(id);
  });
  await send(id, 'check the size', 'wait', 'person');
  await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  const row = store.getEvents(id).find((e) => e.kind === 'user');
  const file = path.join(process.env.TASKDESK_DATA!, 'loop', `${store.getTask(id)!.sessionId}.json`);
  const saved = fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('check the size');
  assert.deepEqual({ queued: !!row?.queued, saved }, { queued: true, saved: false });
});

test('refused again at the reset its provider named, a chat waits longer instead of starting turn after turn', async () => {
  why = 'Quota exceeded. Please retry in 0.2s.';
  const c = await failed(429);
  const now = () => store.getTask(c.id)!;
  await until('the second wait is a minute', () => now().pending === 'limit' && (now().limitResetsAt ?? 0) > Date.now() + 50_000);
  assert.equal(now().wakeups?.tries?.limit, 2);
  status = 200;
  await c.tell('go on');
  assert.equal(now().wakeups?.tries?.limit, undefined, 'a turn that works starts the count again');
});

test('a usage limit with a queued follow-up still pauses at the limit and keeps the follow-up queued', async () => {
  const { id } = store.createTask({ prompt: 'first prompt', cwd: dir, model: 'mock', provider: p.id });
  status = 402;
  why = 'Insufficient credits: quota exceeded.';
  let release = () => {};
  hold = new Promise((r) => (release = r));
  const before = asked;
  const turn = send(id, 'first prompt', 'wait', 'person');
  await until('model request in flight', () => asked > before && isRunning(id));
  await send(id, 'queued follow-up', 'wait', 'person');
  hold = null;
  release();
  await turn;
  await until('turn settles', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  assert.equal(asked - before, 1, 'does not immediately retry the exhausted provider');
  assert.equal(store.getTask(id)?.pending, 'limit');
  const follow = store.getEvents(id).find((e) => e.kind === 'user' && e.text === 'queued follow-up') as { queued?: boolean };
  assert.equal(!!follow?.queued, true, 'queued follow-up waits in Task.unread');
  status = 200;
  await send(id, 'resume now', 'wait', 'person');
  await until('resumed turn finishes', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  assert.deepEqual([times('first prompt'), times('queued follow-up'), times('resume now')], [1, 1, 1]);
  assert.equal(!!(store.getEvents(id).find((e) => e.kind === 'user' && e.text === 'queued follow-up') as { queued?: boolean })?.queued, false);
});

test('a new session whose first call failed hears the conversation so far with the next message', async () => {
  const { id } = store.createTask({ prompt: 'the launch is on Friday', cwd: dir, model: 'mock', provider: p.id });
  const tell = async (text: string) => {
    await send(id, text, 'wait', 'person');
    await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  };
  status = 200;
  await tell('the launch is on Friday');
  await tell('something else');
  // After a rewind the next turn starts a new session.
  await rewind(id, store.getEvents(id).find((e) => e.kind === 'user' && e.text === 'something else')!.id, { code: false, conversation: true });
  status = 400;
  await tell('write the invitation');
  status = 200;
  read = '';
  await tell('try again');
  assert.match(read, /the launch is on Friday/);
});

test('a /compact that gets no summary back says so in the chat', async () => {
  const { id, tell } = await failed(200);
  answer = '';
  await tell('/compact');
  answer = 'ok';
  assert.equal(store.getTask(id)!.pending, 'error');
  assert.ok(store.getEvents(id).some((e) => e.kind === 'error' && e.text === 'Loop could not compact this conversation.'));
});

// The loop has the message once it saved it in its session, before it asks the model (engineGot): a crash before that
// hands it to the next turn (Task.unsent, notRead), one after does not.
test('a crash before the loop saved the message hands it over; once saved, never', async () => {
  // Given: a new Ollama chat, whose context window lookup comes before the loop saves the message (a model whose
  // window no earlier test looked up).
  status = 200;
  const ollama = providers.listProviders().find((x) => x.kind === 'ollama') ?? providers.addProvider({ kind: 'ollama', name: 'Ollama', baseUrl: p.baseUrl, models: ['mock'] });
  const { id } = store.createTask({ prompt: 'count the files', cwd: dir, model: 'mock-count', provider: ollama.id });
  const seen: [string, string[]][] = [];
  // The model's answer is not needed: the turn stops at its call (this fake speaks only the OpenAI API).
  const look = (q: http.IncomingMessage) => {
    seen.push([q.url ?? '', notRead(store.getTask(id)!, []).map((m) => m.text)]);
    if (q.url === '/api/chat') stop(id);
  };
  model.on('request', look);
  // When: the turn runs up to the model's call.
  try {
    await send(id, 'count the files', 'wait', 'person');
    await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  } finally {
    model.off('request', look);
  }
  // Then: at the lookup a crash hands it over; at the model's call it is in the session.
  assert.deepEqual(seen, [['/api/show', ['count the files']], ['/api/chat', []]]);
});

test('a Stop before the model answered a message taken in between tool calls leaves it Queued, out of the session', async () => {
  const { id } = store.createTask({ prompt: 'list files', cwd: dir, model: 'mock', provider: p.id });
  status = 200;
  fine = 1; // the first call asks for a tool, so the loop takes the waiting message before its next call
  let [first, second] = [() => {}, () => {}];
  hold = new Promise((r) => (first = r));
  const before = asked;
  const turn = send(id, 'list files', 'wait', 'person');
  await until('the model works on the first step', () => asked > before && isRunning(id));
  await send(id, 'also count them', 'wait', 'person');
  hold = new Promise((r) => (second = r));
  first();
  await until('the loop asks the model about the taken message', () => asked > before + 1);
  stop(id);
  await turn;
  await until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  (hold = null), second();
  const row = store.getEvents(id).find((e) => e.kind === 'user' && e.text === 'also count them') as { queued?: boolean };
  const file = path.join(process.env.TASKDESK_DATA!, 'loop', `${store.getTask(id)!.sessionId}.json`);
  assert.deepEqual({ queued: !!row.queued, inSession: fs.readFileSync(file, 'utf8').includes('also count them') }, { queued: true, inSession: false });
  read = '';
  await send(id, 'what now', 'wait', 'person');
  await until('the next turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  assert.deepEqual([times('also count them'), /Stop was pressed[^)]*also count them/.test(read)], [1, false]);
});

test('an error before the model answered a message taken in between tool calls leaves it Queued, and a Delete keeps it from the agent', async () => {
  const { id } = store.createTask({ prompt: 'list files', cwd: dir, model: 'mock', provider: p.id });
  const settled = () => until('the turn ends', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  status = 400;
  why = 'no';
  fine = 1; // the first call asks for a tool, the next one, with the waiting message, fails
  let first = () => {};
  hold = new Promise((r) => (first = r));
  const before = asked;
  const turn = send(id, 'list files', 'wait', 'person');
  await until('the model works on the first step', () => asked > before && isRunning(id));
  await send(id, 'also delete them', 'wait', 'person');
  (hold = null), first();
  await turn;
  await settled();
  const row = store.getEvents(id).find((e) => e.kind === 'user' && e.text === 'also delete them') as { id: string; queued?: boolean };
  assert.equal(row.queued, true);
  await cancelQueued(id, row.id);
  status = 200;
  await send(id, 'what now', 'wait', 'person');
  await settled();
  assert.deepEqual([times('also delete them'), times('what now')], [0, 1]);
});
