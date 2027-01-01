// The web's sends repeat safely (#2979, #2973): a reply sent again with the same Idempotency-Key (Retry after a lost
// answer) reaches the agent once, as on the phone listener (idempotency.ts). Runs server/index.ts in a child process
// with its own data folder (no service sockets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { until } from './testuntil.ts';
import { randomPort } from './testport.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a web reply sent again with the same Idempotency-Key reaches the task once', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-webidem-'));
  const data = path.join(dir, 'data');
  fs.mkdirSync(path.join(dir, 'home'));
  fs.mkdirSync(data);
  const now = Date.now();
  fs.writeFileSync(path.join(data, 'tasks.json'), JSON.stringify([{ id: 'aaaa0001', title: 'T', prompt: 'x', cwd: dir, model: 'm', status: 'input', busy: false, pending: 'reply', sessionId: null, autoTurns: 0, costUsd: 0, createdAt: now, updatedAt: now, queue: [], lastMode: 'continue' }]));
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Alex', keepAwake: false, onboardedAt: 1 }));
  const port = randomPort();
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: path.join(dir, 'home'), TASKDESK_DATA: data, TASKDESK_PORT: String(port), TASKDESK_MOBILE: '0', TASKDESK_CLAUDE: '/usr/bin/false', TASKDESK_RETRO: 'off' };
  const child = spawn(process.execPath, ['server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  try {
    await until('the service to start', () => log.includes(`127.0.0.1:${port}`), 10_000, { detail: () => log });
    const base = `http://127.0.0.1:${port}/api/tasks/aaaa0001`;
    const send = (key: string) =>
      fetch(`${base}/reply`, { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify({ text: 'Only once please', mode: 'wait' }) });
    const first = await send('web-0123456789abcdef');
    assert.equal(first.status, 200);
    const again = await send('web-0123456789abcdef');
    assert.equal(again.status, 200);
    assert.equal(again.headers.get('idempotent-replay'), 'true', 'Retry gets the first answer');
    const mine = async () => ((await (await fetch(`${base}/events`, { headers: { 'x-taskdesk': '1' } })).json()) as { kind: string; text?: string }[]).filter((e) => e.kind === 'user' && e.text === 'Only once please').length;
    assert.equal(await mine(), 1);
    // A new message (a new key) is a new send.
    assert.equal((await send('web-fedcba9876543210')).status, 200);
    assert.equal(await mine(), 2);
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
