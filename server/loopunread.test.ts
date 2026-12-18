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
let usage = true;
/** Calls that still work before `status` counts. */
let fine = 0;
/** The person's and Dreamshift's messages in the last request the model answered. */
let read = '';
const model = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    if (!q.url?.includes('chat/completions')) return void res.end('{"parameters": "num_ctx 200000"}');
    const j = JSON.parse(body) as { messages: { role: string; content: unknown }[]; tools?: unknown[] };
    const step = fine > 0 && !!j.tools;
    if (step) fine--;
    else if (status !== 200 && j.tools) return void res.writeHead(status).end('{"error": {"message": "no"}}');
    if (j.tools) read = j.messages.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n');
    const message = step ? { tool_calls: [{ id: 'c1', function: { name: 'Bash', arguments: '{"command": "true"}' } }] } : { content: 'ok' };
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message, finish_reason: 'stop' }], ...(usage ? { usage: { prompt_tokens: 9, completion_tokens: 1 } } : {}) }));
  });
});
await new Promise<void>((r) => model.listen(0, '127.0.0.1', r));

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { cancelQueued, isRunning, send } = await import('./runner.ts');
const p = providers.addProvider({ kind: 'ollama', name: 'Loop', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}`, models: ['mock'] });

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
