import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calendarDays, dateText, dayText, otherYear, stampText, weekdayText } from './dayyear.ts';
import { dayMonth } from './ago.ts';
import { langLocale, type Lang } from './i18n.ts';

type Case = { name: string; lang: Lang; day?: string; year?: boolean; weekday?: string; stamp?: string; now?: string; want: string };
const { cases } = JSON.parse(readFileSync(new URL('./datetext.cases.json', import.meta.url), 'utf8')) as { cases: Case[] };
// A wall-clock time of this computer's zone, as the phones' tests read it in theirs.
const at = (s: string) => new Date(s).getTime();

test('the shared cases: day, weekday and stamp in each language (the same the phone apps run)', () => {
  assert.ok(cases.length >= 30);
  for (const c of cases) {
    const loc = langLocale(c.lang);
    const got = c.day ? dayText(at(c.day), c.year, loc) : c.weekday ? weekdayText(at(c.weekday), loc) : stampText(at(c.stamp!), at(c.now!), loc);
    assert.equal(got, c.want, c.name);
  }
});

test('a stamp in a Bot\'s own zone counts that zone\'s days and shows its time', () => {
  const noonUtc = Date.UTC(2026, 11, 18, 12);
  // 23:30 UTC on the 18th is the 19th, 08:30 in Tokyo: another day there.
  assert.equal(stampText(Date.UTC(2026, 11, 18, 23, 30), noonUtc, 'en-GB', 'Asia/Tokyo'), 'Sat 08:30');
  assert.equal(stampText(Date.UTC(2026, 11, 18, 23, 30), noonUtc, 'en-GB', 'UTC'), '23:30');
});

test("a day in another year names its year, this year's does not", () => {
  const now = new Date(2027, 0, 3, 12).getTime();
  const dec = new Date(2026, 11, 20, 9).getTime();
  const jan = new Date(2027, 0, 5, 9).getTime();
  assert.equal(otherYear(dec, now), true);
  assert.equal(otherYear(jan, now), false);
  const opts = { day: 'numeric', month: 'short' } as const;
  assert.equal(dateText(dec, now, opts, 'en-GB'), '20 Dec 2026');
  assert.equal(dateText(jan, now, opts, 'en-GB'), '5 Jan');
  assert.equal(dateText(jan, now, { ...opts, weekday: 'short' }, 'en-GB'), 'Tue 5 Jan');
});

test("the web's English writes as the phones do (en-GB), not the system's en-US", () => {
  assert.equal(langLocale('en'), 'en-GB');
  const now = new Date(2026, 11, 18, 12).getTime();
  assert.equal(dayMonth(new Date(2026, 11, 24, 12).getTime(), now), '24 Dec');
  assert.equal(stampText(new Date(2026, 10, 27, 9).getTime(), now, langLocale('en')), '27 Nov 09:00');
});

test('a stamp counts calendar days of the zone across a clock change', () => {
  // Berlin leaves summer time in the night to 25 Oct 2026: that day has 25 hours, still one day.
  const noon24 = Date.UTC(2026, 9, 24, 10); // 12:00 in Berlin (CEST)
  assert.equal(stampText(Date.UTC(2026, 9, 31, 8), noon24, 'en-GB', 'Europe/Berlin'), '31 Oct 09:00');
  assert.equal(stampText(Date.UTC(2026, 9, 30, 8), noon24, 'en-GB', 'Europe/Berlin'), 'Fri 09:00');
  // West of UTC the evening is already the next day in UTC: the zone's own day counts.
  assert.equal(stampText(Date.UTC(2026, 11, 19, 3), Date.UTC(2026, 11, 18, 20), 'en-GB', 'America/Los_Angeles'), '19:00');
});

test('calendarDays in a named zone counts that zone\'s days, whatever the computer\'s zone', () => {
  // 20:00 in Los Angeles is already the next day in UTC: the same day there, the next in UTC.
  const evening = Date.parse('2026-12-28T20:00:00-08:00');
  const lateEvening = Date.parse('2026-12-28T23:30:00-08:00');
  assert.equal(calendarDays(evening, lateEvening, 'America/Los_Angeles'), 0);
  assert.equal(calendarDays(Date.parse('2026-12-28T12:00:00Z'), evening, 'UTC'), 1);
  assert.equal(calendarDays(evening, Date.parse('2026-12-29T09:00:00-08:00'), 'America/Los_Angeles'), 1);
  // Over Lord Howe's half-hour change and the year end.
  assert.equal(calendarDays(Date.parse('2026-10-03T23:00:00+10:30'), Date.parse('2026-10-04T23:00:00+11:00'), 'Australia/Lord_Howe'), 1);
  assert.equal(otherYear(Date.parse('2026-12-31T20:00:00-08:00'), Date.parse('2026-12-31T12:00:00-08:00'), 'America/Los_Angeles'), false);
  assert.equal(otherYear(Date.parse('2026-12-31T20:00:00-08:00'), Date.parse('2026-12-31T12:00:00-08:00'), 'UTC'), true);
  const saved = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Tokyo';
    assert.equal(calendarDays(evening, lateEvening, 'America/Los_Angeles'), 0);
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test('calendarDays counts local calendar days, also over a day the clocks change', () => {
  const at = (y: number, m: number, d: number, h: number) => new Date(y, m, d, h).getTime();
  assert.equal(calendarDays(at(2026, 11, 28, 0), at(2026, 11, 28, 23)), 0);
  assert.equal(calendarDays(at(2026, 11, 28, 23), at(2026, 11, 29, 1)), 1);
  assert.equal(calendarDays(at(2026, 11, 29, 1), at(2026, 11, 28, 23)), -1);
  assert.equal(calendarDays(at(2026, 11, 31, 12), at(2027, 0, 1, 12)), 1);
  const saved = process.env.TZ;
  try {
    // The 23-hour and the 25-hour day, in Europe and in the US.
    process.env.TZ = 'Europe/Berlin';
    assert.equal(calendarDays(Date.parse('2026-03-28T23:30:00+01:00'), Date.parse('2026-03-30T00:30:00+02:00')), 2);
    assert.equal(calendarDays(Date.parse('2026-10-25T00:30:00+02:00'), Date.parse('2026-10-25T23:30:00+01:00')), 0);
    assert.equal(calendarDays(Date.parse('2026-10-25T00:30:00+02:00'), Date.parse('2026-10-26T00:10:00+01:00')), 1);
    process.env.TZ = 'America/New_York';
    assert.equal(calendarDays(Date.parse('2026-03-07T23:30:00-05:00'), Date.parse('2026-03-09T00:30:00-04:00')), 2);
    assert.equal(calendarDays(Date.parse('2026-11-01T00:30:00-04:00'), Date.parse('2026-11-01T23:30:00-05:00')), 0);
    assert.equal(calendarDays(Date.parse('2026-11-01T00:30:00-04:00'), Date.parse('2026-11-02T00:10:00-05:00')), 1);
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test("dateText compares years in the calendar's time zone", () => {
  const now = Date.UTC(2026, 11, 31, 12);
  const at = Date.UTC(2026, 11, 31, 20);
  const opts = { day: 'numeric', month: 'long' } as const;
  assert.equal(dateText(at, now, { ...opts, timeZone: 'Asia/Karachi' }, 'en-GB'), '1 January 2027');
  assert.equal(dateText(at, now, { ...opts, timeZone: 'UTC' }, 'en-GB'), '31 December');
});
