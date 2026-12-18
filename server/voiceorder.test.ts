// A new task started by a voice message while Dreamshift still chooses its folder: what is sent meanwhile shows below
// the voice message and reaches the agent after it (the chat's order is the order things were sent, like WhatsApp).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-voiceorder-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const voice = await import('./voice.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

const wav = (seconds: number) => {
  const data = Math.round(seconds * 16000) * 2;
  const b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  return b;
};
test('folder "auto" + voice message: a text sent while it is transcribed shows below it', async () => {
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  voice._resetVoice(async () => {
    await slow;
    return 'Kleine neue Aufgabe: Shortcuts wie bei Superhuman.';
  });
  const v = voice.saveVoice(wav(2), null);
  const r = await callApi(LOCAL_CTX, 'POST', '/api/tasks', { prompt: '', cwd: 'auto', voice: v.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = (r.body as { id: string }).id;
  const users = () => store.getEvents(id).filter((e) => e.kind === 'user');
  // The voice message shows at once, before anything sent after it.
  await until('first user event', () => users().length === 1, 3000);
  assert.ok(users()[0].kind === 'user' && users()[0].voice);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${id}/reply`, { text: 'Für Dreamshift', mode: 'continue' })).status, 200);
  await until('second user event', () => users().length === 2, 3000);
  assert.equal(users()[1].kind === 'user' && users()[1].text, 'Für Dreamshift');
  // Nothing reached an agent yet: the text waits for the voice message.
  assert.equal(store.getEvents(id).some((e) => e.kind === 'activity' && e.act === 'provider'), false);
  release();
  await until('voice message transcribed', () => {
    const e = users()[0];
    return e.kind === 'user' && e.voice?.state === 'done';
  });
  assert.equal(users()[0].kind === 'user' && users()[0].text, 'Kleine neue Aufgabe: Shortcuts wie bei Superhuman.');
  assert.equal(users()[1].kind === 'user' && users()[1].text, 'Für Dreamshift');
  assert.equal(store.getTask(id)?.prompt, 'Kleine neue Aufgabe: Shortcuts wie bei Superhuman.');
});
