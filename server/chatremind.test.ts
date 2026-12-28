// A reminder set in the person's messenger chat while the chat has a routine: only that chat's answers reach the
// messenger (channels.ts), so the reminder goes back into it when it is due (splitReminder, fireReminders).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chatremind-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'assistant'), { recursive: true });
Object.assign(process.env, { TASKDESK_DATA: data, HOME: dir, TASKDESK_MOBILE: '0', TASKDESK_CLAUDE: path.join(dir, 'no-claude') });

const store = await import('./store.ts');
const ch = await import('./channels.ts');
const { dreamshiftTools } = await import('./tools.ts');
const { fireReminders } = await import('./runner.ts');
const { until } = await import('./testuntil.ts');
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

test('a reminder set in a messenger chat with a routine: when it is due, the answer reaches the messenger', async () => {
  const sent: string[] = [];
  ch.registerChannel({ id: 'telegram', label: 'Fake', available: () => true, live: () => true, linked: () => true, format: (md) => md, maxLen: 4000, send: async (_p, msg) => void sent.push(msg.parts.join('')) });
  ch.startChannels();
  const chat = store.createTask({ prompt: 'hi', cwd: dir, model: 'x', title: 'Personal Assistant', channel: 'whatsapp' });
  store.updateTask(chat.id, { status: 'input', pending: null });
  fs.writeFileSync(path.join(data, 'assistant', 'local.json'), JSON.stringify({ taskId: chat.id, via: 'telegram' }));
  const call = async (name: string, args: object) => {
    const r = await dreamshiftTools(chat.id, () => ({ ask: null, done: null }) as never).find((t) => t.name === name)!.handler(args as never);
    assert.notEqual(r.isError, true, JSON.stringify(r));
  };
  const at = Date.now() + 3 * 3600_000;
  await call('schedule', { cron: '0 8 * * *', prompt: 'Morning briefing.' });
  await call('task_action', { action: 'remind', until: at, text: 'Remind the person to call mom.' });

  // The agent's answer, in whichever chat the reminder goes to.
  fireReminders(at, (async (taskId: string) => void store.addEvent(taskId, { kind: 'assistant', text: 'Time to call mom!' } as never)) as never);
  await until('the messenger sends the answer', () => sent.length > 0, 2000);
  assert.deepEqual(sent, ['Time to call mom!']);
});

// The runner keeps timers of its own.
test('exit', () => void setTimeout(() => process.exit(0), 100));
