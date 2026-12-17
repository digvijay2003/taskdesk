// Stop while a voice message is transcribed: the transcription ends (as with Cancel), the agent never acts on it, the
// bubble says Stopped (Transcribe again sends it), the task stays stopped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until } from './testuntil.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-voicestop-'));
const log = path.join(dir, 'log');
const work = path.join(dir, 'work');
for (const d of [path.join(dir, 'data', 'events'), work]) fs.mkdirSync(d, { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_JUDGE_TIMEOUT_MS = '500';

// A fake Claude Code: logs each message it reads and answers "ok".
const fake = path.join(dir, 'fake.mjs');
fs.writeFileSync(fake, `import fs from 'node:fs'; import readline from 'node:readline';
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n'); const sid = 's1';
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request?.subtype === 'initialize') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: { commands: [], models: [], account: {}, output_style: 'default', available_output_styles: [] } } });
  else if (m.type === 'control_request') out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: {} } });
  else if (m.type === 'user') {
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(m.message.content) + '\\n');
    out({ type: 'system', subtype: 'init', session_id: sid, mcp_servers: [], tools: [], model: 'x', cwd: process.cwd(), permissionMode: 'bypassPermissions', apiKeySource: 'none', slash_commands: [], output_style: 'default', uuid: 'i1' });
    out({ type: 'assistant', message: { id: 'm1', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'ok' }], stop_reason: null, usage: {} }, parent_tool_use_id: null, session_id: sid, uuid: 'a' + Math.random() });
    out({ type: 'result', subtype: 'success', is_error: false, duration_ms: 1, duration_api_ms: 1, num_turns: 1, result: 'ok', session_id: sid, total_cost_usd: 0, usage: {}, uuid: 'r' + Math.random() });
  }
});
process.stdin.on('end', () => process.exit(0));
`);
const sh = path.join(dir, 'claude');
fs.writeFileSync(sh, `#!/bin/bash\nexec '${process.execPath}' '${fake}' "$@"\n`, { mode: 0o755 });
process.env.TASKDESK_CLAUDE = sh;

const store = await import('./store.ts');
const voice = await import('./voice.ts');
const { send, stop, retryVoiceMessage } = await import('./runner.ts');

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reads = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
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
/** An idle task and a voice message to it whose transcription ends at `release()` (or when it is aborted). */
function voiceToIdle(said: string) {
  fs.writeFileSync(log, '');
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  const aborted: boolean[] = [];
  voice._resetVoice(async (_wav, _lang, _person, signal) => {
    signal.addEventListener('abort', () => aborted.push(true), { once: true });
    await slow;
    return said;
  });
  const t = store.createTask({ prompt: 'p', cwd: work, model: 'opus' });
  store.updateTask(t.id, { status: 'input', pending: 'done' });
  const v = voice.saveVoice(wav(2), null);
  voice.claimVoice(v.id, t.id);
  const sending = send(t.id, '', 'continue', 'person', undefined, { voice: v });
  return { id: t.id, sending, release, aborted };
}
const userEv = (id: string) => store.getEvents(id).find((e) => e.kind === 'user' && e.voice);
const stoppedRows = (id: string) => store.getEvents(id).filter((e) => e.kind === 'activity' && e.text === 'Stopped').length;

test('Stop while a voice message is transcribed: the transcription ends, no turn starts, the bubble says Stopped, the task stays stopped', async () => {
  const { id, sending, aborted } = voiceToIdle('please delete the build folder');
  await wait(200);
  assert.equal(store.getTask(id)?.status, 'working');
  stop(id);
  await sending;
  assert.deepEqual(aborted, [true], 'the engine was not stopped');
  const ev = userEv(id);
  assert.ok(ev?.kind === 'user' && ev.voice?.state === 'failed');
  assert.equal(ev.voice?.error, voice.STOPPED);
  await wait(1000);
  assert.deepEqual(reads(), [], 'the agent read the message sent before Stop');
  assert.equal(store.getTask(id)?.status, 'input');
  assert.equal(store.getTask(id)?.pending, 'stopped');
  assert.equal(stoppedRows(id), 1);
});

test('Transcribe again after a Stop: the agent gets the whole voice message, as the first time', async () => {
  const { id, sending, release } = voiceToIdle('please list the build folder');
  await wait(200);
  stop(id);
  await sending;
  release();
  const ev = userEv(id)!;
  assert.equal(retryVoiceMessage(id, ev.id), null);
  await until('Transcribe again reached the agent', () => reads().length > 0);
  assert.match(reads()[0], /please list the build folder/);
  assert.doesNotMatch(reads()[0], /was transcribed again/, 'the agent never read it before');
});

test('a message typed after Stop, while the voice message is still transcribed, still runs, and the voice message is not sent as one', async () => {
  const { id, sending, release } = voiceToIdle('please delete the build folder');
  await wait(200);
  stop(id);
  await wait(5);
  const typed = send(id, 'never mind, just list the files', 'continue', 'person');
  release();
  // A send that starts a turn resolves only when the turn has ended: the test waits for what the agent read.
  void sending;
  void typed;
  await until('the message sent after Stop reached the agent', () => reads().length > 0);
  await wait(500);
  // Only the typed message is sent; the voice message is at most in the conversation a new session is handed.
  assert.equal(reads().length, 1);
  assert.match(reads()[0], /never mind, just list the files"$/);
  assert.doesNotMatch(reads()[0], /^"please delete/);
});

test('a voice message with no Stop reaches the agent once it is transcribed', async () => {
  const { id, sending, release } = voiceToIdle('please list the build folder');
  await wait(200);
  release();
  void sending;
  await until('the agent read the voice message', () => reads().length > 0);
  assert.match(reads()[0], /please list the build folder/);
  assert.equal(stoppedRows(id), 0);
});

test('a message typed behind a voice message, then Stop: it stays Queued for the next turn (#4213)', async () => {
  const { id, sending } = voiceToIdle('please delete the build folder');
  const typed = send(id, 'and use the staging database', 'continue', 'person');
  await until('the typed message is in the chat', () => store.getEvents(id).some((e) => e.kind === 'user' && e.text === 'and use the staging database'));
  stop(id);
  await Promise.all([sending, typed]);
  assert.deepEqual(store.getTask(id)!.unread?.map((u) => u.text), ['and use the staging database']);
  assert.deepEqual(reads(), [], 'nothing reached the agent at the Stop');
});

test('exit', () => {
  setTimeout(() => process.exit(0), 100);
});
