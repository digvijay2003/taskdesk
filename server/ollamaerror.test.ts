// Ollama answers a loop turn with HTTP 500 (a model that does not fit, its load timeout, a crashed runner): the chat
// shows the error with Ollama's own words at once, like other providers' failures, instead of a silent turn (#5784).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { until } from './testuntil.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ollamaerror-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_OWN_LOOP = '1';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

/** Requests per path, and the num_ctx each chat call asked for. */
const seen: { path: string; numCtx?: unknown }[] = [];
let fail = true;
const ollama = http.createServer((q, res) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    const url = q.url ?? '';
    if (url === '/api/show') return void res.end(JSON.stringify({ model_info: { 'qwen2.context_length': 131072 } }));
    const j = body ? (JSON.parse(body) as { options?: { num_ctx?: unknown } }) : {};
    seen.push({ path: url, numCtx: j.options?.num_ctx });
    if (url !== '/api/chat') return void res.writeHead(404).end('404 page not found');
    if (fail) return void res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'model requires more system memory (5.6 GiB) than is available (1.2 GiB)' }));
    res.writeHead(200, { 'content-type': 'application/x-ndjson' });
    res.end(`${JSON.stringify({ model: 'mock', message: { role: 'assistant', content: 'hello' }, done: true, done_reason: 'stop', prompt_eval_count: 9, eval_count: 1 })}\n`);
  });
});
await new Promise<void>((r) => ollama.listen(0, '127.0.0.1', r));
after(() => void ollama.close());

const store = await import('./store.ts');
const providers = await import('./providers.ts');
const { isRunning, send } = await import('./runner.ts');
const p = providers.addProvider({ kind: 'ollama', name: 'Ollama', baseUrl: `http://127.0.0.1:${(ollama.address() as AddressInfo).port}`, models: ['mock'] });

test('a 500 from Ollama ends the turn with its words in an error row, asked once (#5784)', async () => {
  const { id } = store.createTask({ prompt: 'hello', cwd: dir, model: 'mock', provider: p.id });
  await send(id, 'hello', 'wait', 'person');
  await until('the turn ends in an error', () => !isRunning(id) && store.getTask(id)?.status === 'input');
  const task = store.getTask(id)!;
  assert.equal(task.pending, 'error');
  const err = store.getEvents(id).find((e) => e.kind === 'error') as { text: string } | undefined;
  assert.ok(err, 'an error row');
  assert.equal(err.text, 'Ollama answered 500: model requires more system memory (5.6 GiB) than is available (1.2 GiB). Check that Ollama runs and has the memory for the model, press Resume to try again, or pick another model: ⌘⇧M (⌘K → Model…).');
  // Once: no silent retries while the chat shows nothing, and on Ollama's native API with Dreamshift's num_ctx.
  const chats = seen.filter((s) => s.path === '/api/chat');
  assert.equal(chats.length, 1);
  assert.equal(chats[0].numCtx, 32768);
  assert.equal(seen.filter((s) => s.path.includes('chat/completions')).length, 0);
  // No bug report offer: it is no bug of Dreamshift.
  assert.equal(store.getEvents(id).filter((e) => e.kind === 'ask').length, 0);

  // Resume: the same message goes to Ollama again, and its answer shows.
  fail = false;
  await send(id, 'try again', 'wait', 'person');
  await until('the next turn answers', () => !isRunning(id) && store.getEvents(id).some((e) => e.kind === 'assistant' && e.text === 'hello'));
});
