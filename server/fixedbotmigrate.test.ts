// Fixed Bots saved before #8470 kept a copy of the default name, face and description in task.bot: with Telegram
// linked the description said "in WhatsApp" for good. The one-time step drops those copies and keeps the person's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-fixedbotmigrate-'));
process.env.TASKDESK_DATA = dir;
const task = (id: string, extra: object) => ({ id, title: id, prompt: 'p', cwd: '/tmp', model: 'm', status: 'input', busy: false, pending: null, sessionId: null, autoTurns: 0, costUsd: 0, createdAt: 1, updatedAt: 1, queue: [], lastMode: 'continue', ...extra });
const rest = { budget: 0, level: 1, dir: '', since: 1, spends: [] };
const WA = 'Your personal assistant in WhatsApp: travel and bookings, reminders, mails and the daily summary. You talk to it there; it runs there.';
const INBOX = 'Goes through every new message of your Inbox: archives what your sorting rules say, writes drafts where a reply makes sense, and sums up what you need to know.';
fs.writeFileSync(
  path.join(dir, 'tasks.json'),
  JSON.stringify([
    // Saved the old way (first save of Bot settings): every default copied, only the name the person's.
    task('wa', { channel: 'whatsapp', bot: { ...rest, name: 'Reel', face: 'g:smile', job: WA } }),
    // The web sent the defaults through tr: a German save.
    task('wade', { channel: 'whatsapp', bot: { ...rest, name: 'Persönlicher Assistent', face: 'g:smile', job: 'Dein persönlicher Assistent in WhatsApp: Reisen und Buchungen, Erinnerungen, Mails und die tägliche Übersicht. Du schreibst ihm dort; er arbeitet dort.' } }),
    // The description the page showed with two messengers linked then, and the first wording.
    task('watwo', { channel: 'whatsapp', bot: { ...rest, job: 'Your personal assistant in Telegram, WhatsApp: travel and bookings, reminders, mails and the daily summary. You talk to it there; it runs there.' } }),
    task('wafirst', { channel: 'whatsapp', bot: { ...rest, job: 'Your personal assistant in WhatsApp: travel and bookings, reminders, mails and the daily summary. You talk to it in WhatsApp; it runs there.' } }),
    task('inbox', { channel: 'inbox', bot: { ...rest, name: 'Inbox manager', face: 'g:inbox:blue', job: INBOX } }),
    // The person's own description and face stay; the default name next to them goes (it shows the same).
    task('own', { channel: 'whatsapp', bot: { ...rest, name: 'Personal Assistant', face: 'g:owl:teal', job: 'Books my trains.' } }),
    // An ordinary Bot with the same words is not a fixed one: untouched.
    task('plain', { bot: { ...rest, name: 'Personal Assistant', face: 'g:smile', job: WA } }),
  ]),
);

const store = await import('./store.ts');
const { migrateFixedBotDefaults } = await import('./migrate.ts');
const bots = await import('./bots.ts');

test('copies of the old fixed-Bot defaults go once; the person\'s own name, face and description stay', () => {
  assert.equal(migrateFixedBotDefaults(), 6);
  const bot = (id: string) => store.getTask(id)!.bot as Record<string, unknown>;
  assert.deepEqual(bot('wa'), { ...rest, name: 'Reel' });
  assert.deepEqual(bot('wade'), rest);
  assert.deepEqual(bot('watwo'), rest);
  assert.deepEqual(bot('wafirst'), rest);
  assert.deepEqual(bot('inbox'), rest);
  assert.deepEqual(bot('own'), { ...rest, face: 'g:owl:teal', job: 'Books my trains.' });
  assert.equal(bots.fixedBotOf(store.getTask('own')!).name, 'Personal Assistant');
  assert.deepEqual(bot('plain'), { ...rest, name: 'Personal Assistant', face: 'g:smile', job: WA });
  // Written at once, and a second start finds nothing left.
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'tasks.json'), 'utf8')) as { id: string; bot?: Record<string, unknown> }[];
  assert.deepEqual(disk.find((t) => t.id === 'wa')!.bot, { ...rest, name: 'Reel' });
  assert.equal(migrateFixedBotDefaults(), 0);
});

test('with Telegram linked, the migrated Personal Assistant names Telegram under the person\'s own name', () => {
  const shown = bots.fixedBotOf(store.getTask('wa')!, ['Telegram']);
  assert.equal(shown.name, 'Reel');
  assert.equal(shown.face, 'g:smile');
  assert.match(shown.job, /^Your personal assistant in Telegram:/);
});
