// When an approval on the phone ends ("Access to google-acme until 14:30"), the time is on the person's clock, not the
// server's: a server in UTC and a person in Karachi (UTC+5) read the same 14:30 the phone showed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.TZ = 'UTC'; // the server runs in UTC; one test below moves it to Berlin
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-accesstime-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';

const { clockLabel } = await import('./cronzone.ts');

const until = Date.parse('2026-12-13T09:30:00Z');

test('an approval ends at 14:30 in Karachi and 01:30 in Los Angeles, on a server in UTC', () => {
  assert.equal(clockLabel(until, 'Asia/Karachi'), '14:30');
  assert.equal(clockLabel(until, 'America/Los_Angeles'), '01:30');
  // Without a zone, or with one the server does not know: the server's, as before.
  assert.equal(clockLabel(until), '09:30');
  assert.equal(clockLabel(until, null), '09:30');
  assert.equal(clockLabel(until, 'Not/AZone'), '09:30');
});
