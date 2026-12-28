// Dreamshift's own agent loop on Ollama's native chat API (#5783) and Ollama's errors in the chat (#5784).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { apiMessage, askOnce, complete, LoopHttpError, ollamaChatUrl, ollamaMessages, patientFetch, runLoop, withCause, type Msg } from './agentloop.ts';
import { loopHttpText } from './loopturn.ts';
import { notABug } from './bugreport.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-ollama-loop-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

type Line = Record<string, unknown>;
type Answer = { lines?: Line[]; status?: number; body?: string; cut?: boolean };

/** A fake Ollama: `/api/chat` answers from `script` in order as NDJSON (or an error status), every request recorded. */
async function fakeOllama(script: Answer[]) {
  const seen: { url: string; body: Record<string, unknown> }[] = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      seen.push({ url: req.url ?? '', body: JSON.parse(body) as Record<string, unknown> });
      const a = script[n++] ?? { lines: [{ message: { content: 'done' }, done: true, done_reason: 'stop' }] };
      if (a.status) return void res.writeHead(a.status, { 'content-type': 'application/json' }).end(a.body ?? '');
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      for (const l of a.lines ?? []) res.write(`${JSON.stringify({ model: 'qwen2.5:0.5b', ...l })}\n`);
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('ollamaChatUrl: the native chat API, also from an address given with its OpenAI path', () => {
  assert.equal(ollamaChatUrl('http://127.0.0.1:11434'), 'http://127.0.0.1:11434/api/chat');
  assert.equal(ollamaChatUrl('http://127.0.0.1:11434/'), 'http://127.0.0.1:11434/api/chat');
  assert.equal(ollamaChatUrl('http://127.0.0.1:11434/v1/'), 'http://127.0.0.1:11434/api/chat');
});

test('ollamaMessages: tool call arguments as objects, a tool result names its call', () => {
  const msgs: Msg[] = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"file_path":"/x"}' } }, { id: 'c2', type: 'function', function: { name: 'Bash', arguments: '{bad' } }], reasoning_details: [{ type: 'reasoning.text', text: 't' }] },
    { role: 'tool', tool_call_id: 'c1', content: 'file' },
    { role: 'tool', tool_call_id: 'c2', content: 'Error: not JSON' },
  ];
  assert.deepEqual(ollamaMessages(msgs), [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'Read', arguments: { file_path: '/x' } } }, { id: 'c2', function: { name: 'Bash', arguments: {} } }] },
    { role: 'tool', content: 'file', tool_call_id: 'c1', tool_name: 'Read' },
    { role: 'tool', content: 'Error: not JSON', tool_call_id: 'c2', tool_name: 'Bash' },
  ]);
});

test('Ollama: the loop asks the native API for its window as num_ctx and reads the NDJSON answer (#5783)', async () => {
  const s = await fakeOllama([
    { lines: [{ message: { content: '', thinking: 'Let me look.' } }, { message: { content: '', tool_calls: [{ id: 'call_a', function: { index: 0, name: 'Bash', arguments: { command: 'echo hi' } } }] } }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 4638, prompt_eval_cached_count: 4000, eval_count: 20 }] },
    { lines: [{ message: { content: 'It said ' } }, { message: { content: 'hi.' } }, { message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 4700, prompt_eval_cached_count: 4638, eval_count: 5 }] },
  ]);
  const usage: { prompt: number; cached: number; completion: number }[] = [];
  const thoughts: string[] = [];
  const r = await runLoop({ baseUrl: `${s.url}/v1`, model: 'qwen2.5:0.5b', system: 'sys', sessionFile: path.join(dir, 'native.json'), cwd: dir, contextWindow: 32768, ollamaContext: 32768, maxTokens: 2000, onUsage: (u) => usage.push(u), onThought: (t) => thoughts.push(t) }, 'run echo', 's1');
  await s.close();
  assert.equal(r.lastText, 'It said hi.');
  assert.equal(s.seen.length, 2);
  assert.ok(s.seen.every((x) => x.url === '/api/chat'));
  assert.deepEqual(s.seen[0].body.options, { num_ctx: 32768, num_predict: 2000 });
  assert.equal(s.seen[0].body.stream, true);
  assert.ok(Array.isArray(s.seen[0].body.tools));
  // The tool call went back as Ollama's own shape, its result named after it.
  const second = s.seen[1].body.messages as Record<string, unknown>[];
  assert.deepEqual(second.at(-2), { role: 'assistant', content: '', tool_calls: [{ id: 'call_a', function: { name: 'Bash', arguments: { command: 'echo hi' } } }] });
  assert.equal(second.at(-1)!.role, 'tool');
  assert.equal(second.at(-1)!.tool_name, 'Bash');
  assert.match(String(second.at(-1)!.content), /hi/);
  assert.deepEqual(usage.map((u) => [u.prompt, u.cached, u.completion]), [[4638, 4000, 20], [4700, 4638, 5]]);
  assert.deepEqual(thoughts, ['Let me look.']);
});

test('Ollama: a one-shot question goes to the native API with the same num_ctx', async () => {
  const s = await fakeOllama([{ lines: [{ message: { content: 'yes' }, done: true, done_reason: 'stop' }] }]);
  assert.equal(await askOnce({ baseUrl: s.url, model: 'm', ollamaContext: 16384 }, 'sys', 'q'), 'yes');
  await s.close();
  assert.equal(s.seen[0].url, '/api/chat');
  assert.deepEqual(s.seen[0].body.options, { num_ctx: 16384 });
});

test('Ollama: a cut answer (done_reason length) and a stream without its done line', async () => {
  const s = await fakeOllama([
    { lines: [{ message: { content: 'partial' }, done: true, done_reason: 'length' }] },
    { lines: [{ message: { content: 'never ends' } }] },
    { lines: [{ message: { content: 'never ends' } }] },
    { lines: [{ message: { content: 'never ends' } }] },
  ]);
  const cut = await complete({ baseUrl: s.url, model: 'm', ollamaContext: 8192 }, [{ role: 'user', content: 'x' }], []);
  assert.equal(cut.finish, 'length');
  await assert.rejects(complete({ baseUrl: s.url, model: 'm', ollamaContext: 8192 }, [{ role: 'user', content: 'x' }], []), /Model stream ended before completion/);
  await s.close();
  assert.equal(s.seen.length, 4, 'a dropped stream is tried again');
});

test('Ollama: a 500 is thrown at once with the server\'s words, not asked again for minutes (#5784)', async () => {
  const body = JSON.stringify({ error: 'model requires more system memory (5.6 GiB) than is available (1.2 GiB)' });
  const s = await fakeOllama([{ status: 500, body }, { lines: [{ message: { content: 'late' }, done: true }] }]);
  const err = await complete({ baseUrl: s.url, model: 'm', ollamaContext: 32768 }, [{ role: 'user', content: 'x' }], []).catch((e: unknown) => e);
  await s.close();
  assert.ok(err instanceof LoopHttpError);
  assert.equal(err.status, 500);
  assert.equal(s.seen.length, 1);
  assert.equal(apiMessage(err.body), 'model requires more system memory (5.6 GiB) than is available (1.2 GiB)');
});

test('Ollama: an error line in the middle of the stream is the call\'s error', async () => {
  const s = await fakeOllama([{ lines: [{ message: { content: 'Hel' } }, { error: 'llama runner process has terminated: signal: killed' }] }]);
  const err = await complete({ baseUrl: s.url, model: 'm', ollamaContext: 32768 }, [{ role: 'user', content: 'x' }], []).catch((e: unknown) => e);
  await s.close();
  assert.ok(err instanceof LoopHttpError);
  assert.equal(apiMessage(err.body), 'llama runner process has terminated: signal: killed');
});

test('chat completions: a bare JSON error line in an SSE stream (Ollama\'s OpenAI endpoint) is the call\'s error', async () => {
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hel' } }] })}\n\n`);
      res.end(`${JSON.stringify({ error: 'llama runner process has terminated: exit status 2' })}\n`);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const err = await complete({ baseUrl: url, model: 'm' }, [{ role: 'user', content: 'x' }], []).catch((e: unknown) => e);
  await new Promise<void>((r) => server.close(() => r()));
  assert.ok(err instanceof LoopHttpError);
  assert.equal(err.body, 'llama runner process has terminated: exit status 2');
});

test('apiMessage: the words of the error shapes servers send', () => {
  assert.equal(apiMessage('{"error":"boom"}'), 'boom');
  assert.equal(apiMessage('{"error":{"message":"llama-server process has terminated: signal: killed","type":"api_error","param":null,"code":null}}\n'), 'llama-server process has terminated: signal: killed');
  assert.equal(apiMessage('{"message":"nope"}'), 'nope');
  assert.equal(apiMessage('  Internal Server Error\n'), 'Internal Server Error');
  assert.equal(apiMessage(''), '');
});

test('loopHttpText: the chat says what Ollama answered and what to do, without a bug report offer (#5784)', () => {
  const t = loopHttpText({ name: 'Ollama' }, 500, 'llama-server process has terminated: signal: killed', true);
  assert.equal(t, 'Ollama answered 500: llama-server process has terminated: signal: killed. Check that Ollama runs and has the memory for the model, press Resume to try again, or pick another model: ⌘⇧M (⌘K → Model…).');
  assert.ok(notABug(t));
  assert.equal(loopHttpText({ name: 'Ollama' }, 400, 'registry.ollama.ai/library/gemma:2b does not support tools.', false), 'Ollama answered 400: registry.ollama.ai/library/gemma:2b does not support tools.');
  assert.equal(loopHttpText({ name: 'LM Studio' }, 502, '', false), 'LM Studio answered 502 without a reason.');
});

test('withCause: fetch\'s "fetch failed" says why', () => {
  const e = new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' }) });
  assert.equal((withCause(e) as Error).message, 'fetch failed (connect ECONNREFUSED 127.0.0.1:11434)');
  assert.ok(withCause(e) instanceof TypeError);
  const t = new TypeError('fetch failed', { cause: Object.assign(new Error('Headers Timeout Error'), { code: 'UND_ERR_HEADERS_TIMEOUT' }) });
  assert.equal((withCause(t) as Error).message, 'fetch failed (Headers Timeout Error, UND_ERR_HEADERS_TIMEOUT)');
  const plain = new Error('x');
  assert.equal(withCause(plain), plain);
});

test('patientFetch: a streamed answer, an error status with its body, Stop and a refused connection', async () => {
  let release: () => void = () => {};
  const server = http.createServer((req, res) => {
    if (req.url === '/slow') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' });
      res.write('{"a":1}\n');
      release = () => res.end('{"a":2}\n');
      return;
    }
    if (req.url === '/fail') return void res.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"boom"}');
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => res.writeHead(200, { 'content-type': 'application/json', 'x-seen': String(req.headers['x-test'] ?? '') }).end(JSON.stringify({ body })));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const echo = await patientFetch(`${url}/echo`, { method: 'POST', headers: { 'x-test': 'yes' }, body: 'hi' });
    assert.equal(echo.status, 200);
    assert.equal(echo.headers.get('x-seen'), 'yes');
    assert.deepEqual(await echo.json(), { body: 'hi' });
    const fail = await patientFetch(`${url}/fail`);
    assert.equal(fail.ok, false);
    assert.equal(await fail.text(), '{"error":"boom"}');
    const slow = await patientFetch(`${url}/slow`);
    const reading = slow.text();
    release();
    assert.equal(await reading, '{"a":1}\n{"a":2}\n');
    const stop = new AbortController();
    const held = await patientFetch(`${url}/slow`, { signal: stop.signal });
    const body = held.text();
    stop.abort();
    await assert.rejects(body);
    await assert.rejects(patientFetch(`${url}/x`, { signal: AbortSignal.abort() }));
  } finally {
    release();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  }
  await assert.rejects(patientFetch(url), (e: Error) => e instanceof TypeError && e.message === 'fetch failed');
});
