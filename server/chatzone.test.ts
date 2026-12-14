// The WhatsApp chat's log on the person's clock, not the server's (#2757): a server in UTC, the person in India. The
// times the agent reads, the chat day that starts a new session, and the dates of chat_read and chat_search.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TZ = 'UTC';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-chatzone-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const log = await import('./chatlog.ts');
const store = await import('./store.ts');
const { saveSettings } = await import('./settings.ts');
const { parseWhen, taskdeskTools } = await import('./tools.ts');

const IN = 'Asia/Kolkata';
const ist = (s: string) => Date.parse(`${s}+05:30`);

test('the times, the chat day and the tools’ dates follow the person’s zone', () => {
  assert.equal(log.stamp(ist('2026-12-13T19:00'), IN), '2026-12-13 19:00');
  assert.equal(log.renderEntry({ at: ist('2026-12-13T19:00'), from: 'person', ref: 3, text: 'hi' }, 'Ann', IN), '2026-12-13 19:00 · Ann #3: hi');
  // The chat day starts at 04:00 where the person is: 08:00 after a quiet night is a new one, 12:30 that morning is not.
  assert.equal(log.chatDay(ist('2026-12-14T03:59'), IN), '2026-12-13');
  assert.equal(log.chatDay(ist('2026-12-14T04:00'), IN), '2026-12-14');
  assert.equal(log.newDaySession(ist('2026-12-13T23:00'), ist('2026-12-14T08:00'), IN), true);
  assert.equal(log.newDaySession(ist('2026-12-14T08:00'), ist('2026-12-14T12:30'), IN), false);
  // A day or a time the agent names is on the person's clock.
  assert.equal(parseWhen('2026-12-13', false, IN), ist('2026-12-13T00:00'));
  assert.equal(parseWhen('2026-12-13', true, IN), ist('2026-12-14T00:00') - 1);
  assert.equal(parseWhen('2026-12-13 18:30', false, IN), ist('2026-12-13T18:30'));
  assert.equal(parseWhen('2026-12-13', false, 'America/Los_Angeles'), Date.parse('2026-12-13T00:00-08:00'));
  // A time the clock skips (spring forward in Los Angeles) is the time it skipped to; junk is still refused.
  assert.equal(parseWhen('2026-03-08 02:30', false, 'America/Los_Angeles'), Date.parse('2026-03-08T03:30-07:00'));
  for (const s of ['2026-02-31', '2026-12-03 25:10', '0026-12-03']) assert.throws(() => parseWhen(s, false, IN), /Not a date/, s);
  // Without a zone of the person's: the server's clock, as before.
  assert.equal(log.stamp(Date.parse('2026-12-13T13:30Z')), '2026-12-13 13:30');
  assert.equal(parseWhen('2026-12-13'), Date.parse('2026-12-13T00:00Z'));
});

test('chat_read and chat_search read the person’s day and show the person’s times', async () => {
  saveSettings({ timeZone: IN }, null);
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', channel: 'whatsapp' });
  log.appendChat(null, { at: ist('2026-12-12T23:00'), from: 'person', ref: 1, text: 'the evening before' });
  log.appendChat(null, { at: ist('2026-12-13T02:00'), from: 'person', ref: 2, text: 'early on the 13th' });
  log.appendChat(null, { at: ist('2026-12-13T23:00'), from: 'agent', ref: 2, text: 'late on the 13th' });
  log.appendChat(null, { at: ist('2026-12-14T03:00'), from: 'person', ref: 3, text: 'early on the 14th' });
  const all = taskdeskTools(t.id, () => ({ ask: null, done: null }) as never);
  const tool = (name: string) => all.find((d) => d.name === name)!;
  const out = (r: { content: { text: string }[] }) => r.content.map((c) => c.text).join('\n');

  const day = out(await tool('chat_read').handler({ since: '2026-12-13' }));
  assert.match(day, /^2026-12-13 02:00 · .* #2: early on the 13th$/m);
  assert.match(day, /^2026-12-13 23:00 · You \(re #2\): late on the 13th$/m);
  assert.doesNotMatch(day, /the evening before|early on the 14th/);

  const hits = out(await tool('chat_search').handler({ query: 'early', since: '2026-12-13', until: '2026-12-13' }));
  assert.match(hits, /^1 hit\(s\)/);
  assert.match(hits, /> 2026-12-13 02:00 · .* #2: early on the 13th/);
});
