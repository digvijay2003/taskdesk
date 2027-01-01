// Live messages in batches (server/index.ts, `/ws?batch=1`): a window of the app that asks for them gets the messages
// of a few dozen ms as one JSON array, in order; a window without the query gets one message per frame as before.
// Runs server/index.ts in a child process with its own data folder (no service sockets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { randomPort } from './testport.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a batch window gets the same messages in the same order, several per frame', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-livebatch-'));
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
    for (let i = 0; i < 200 && !log.includes(`127.0.0.1:${port}`); i++) await new Promise((r) => setTimeout(r, 50));
    assert.ok(log.includes(`127.0.0.1:${port}`), `service did not start:\n${log}`);
    const open = (q: string) =>
      new Promise<{ frames: unknown[] }>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws${q}`, { headers: { origin: `http://127.0.0.1:${port}` } });
        const got = { frames: [] as unknown[], ws };
        ws.on('message', (d) => got.frames.push(JSON.parse(String(d))));
        ws.on('open', () => resolve(got));
        ws.on('error', reject);
      });
    const plain = (await open('')) as { frames: unknown[]; ws: WebSocket };
    const batch = (await open('?batch=1')) as { frames: unknown[]; ws: WebSocket };
    // At once: the changes land within one batch's time also on a slow machine.
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        fetch(`http://127.0.0.1:${port}/api/tasks/aaaa0001/seen`, { method: 'POST', headers: { 'x-taskdesk': '1', 'content-type': 'application/json' }, body: JSON.stringify({ unread: i % 2 === 0 }) }),
      ),
    );
    await new Promise((r) => setTimeout(r, 300));
    const live = (frames: unknown[]) => frames.flatMap((f) => (Array.isArray(f) ? f : [f])).filter((m) => (m as { type?: string }).type !== 'hb');
    assert.ok(plain.frames.every((f) => !Array.isArray(f)), 'one message per frame without the query');
    assert.ok(live(plain.frames).length >= 6);
    assert.deepEqual(live(batch.frames), live(plain.frames), 'the same messages in the same order');
    assert.ok(batch.frames.length < plain.frames.length, 'fewer frames in batches');
    plain.ws.close();
    batch.ws.close();
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => child.once('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
