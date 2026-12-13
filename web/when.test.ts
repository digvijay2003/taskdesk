import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseWhen, suggestWhen } from './when.ts';

// Friday 20 Nov 2026, 12:08 local time.
const NOW = new Date(2026, 10, 20, 12, 8).getTime();
const d = (y: number, mo: number, day: number, h = 9, m = 0) => new Date(y, mo - 1, day, h, m).getTime();
const H = 3600_000;

test('relative times, also written out (like Superhuman)', () => {
  for (const s of ['2 days', 'in 2 days', '2d', '2 Days', 'two days', '2 tage']) assert.equal(parseWhen(s, NOW), NOW + 48 * H, s);
  assert.equal(parseWhen('3h', NOW), NOW + 3 * H);
  assert.equal(parseWhen('an hour', NOW), NOW + H);
  assert.equal(parseWhen('in 30 min', NOW), NOW + 30 * 60_000);
  assert.equal(parseWhen('1 week', NOW), NOW + 7 * 24 * H);
  assert.equal(parseWhen('2 weeks', NOW), NOW + 14 * 24 * H);
  assert.equal(parseWhen('1 month', NOW), d(2026, 12, 20, 12, 8));
  assert.equal(parseWhen('2 days 9am', NOW), d(2026, 11, 22, 9));
  assert.equal(parseWhen('2 hours 9am', NOW), null);
  // "couple" and "few" with the article people write before them.
  for (const s of ['couple of days', 'a couple of days', 'in a couple of days', 'a couple days']) assert.equal(parseWhen(s, NOW), NOW + 48 * H, s);
  for (const s of ['few hours', 'a few hours', 'in a few hours']) assert.equal(parseWhen(s, NOW), NOW + 3 * H, s);
  assert.equal(parseWhen('a few days 9am', NOW), d(2026, 11, 23, 9));
  assert.equal(suggestWhen('in a few days', NOW)[0]?.at, NOW + 72 * H);
});

test('a month later: a day the month lacks becomes its last day', () => {
  assert.equal(parseWhen('1 month', d(2027, 1, 31, 10)), d(2027, 2, 28, 10));
  assert.equal(parseWhen('1 month', d(2028, 1, 31, 10)), d(2028, 2, 29, 10));
  assert.equal(parseWhen('in 1 month', d(2027, 3, 31, 10)), d(2027, 4, 30, 10));
  assert.equal(parseWhen('1 month', d(2026, 12, 31, 10)), d(2027, 1, 31, 10));
  assert.equal(parseWhen('3 months', d(2026, 11, 30, 10)), d(2027, 2, 28, 10));
  assert.deepEqual(suggestWhen('1 mo', d(2027, 1, 31, 10)), [{ label: 'In 1 month', at: d(2027, 2, 28, 10) }]);
});

// Tomorrow is the next calendar day at the time asked for, also on a night the clocks change. Each time zone runs in
// a node of its own (TZ is read at start), on the evening before the change; UTC has none (the plain case). Nuuk's
// clocks jump at 23:00, so the day after a Friday 23:30 has no 23:30; Santiago's jump at midnight, so that day has no 0:00.
const EVES: Record<string, Record<string, [string, string]>> = {
  'Europe/Berlin': { spring: ['2027-03-27', '2027-03-28'], fall: ['2027-10-30', '2027-10-31'] },
  'America/Los_Angeles': { spring: ['2027-03-13', '2027-03-14'], fall: ['2027-11-06', '2027-11-07'] },
  'America/Nuuk': { spring: ['2027-03-26', '2027-03-27'] },
  'America/Santiago': { spring: ['2027-09-04', '2027-09-05'] },
  UTC: { plain: ['2027-03-27', '2027-03-28'] },
};
const IN_ZONE = `
const w = await import('./when.ts');
const p = (n) => String(n).padStart(2, '0');
const local = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
const out = {};
for (const [name, [eve]] of Object.entries(JSON.parse(process.env.EVES))) {
  const [y, m, day] = eve.split('-').map(Number);
  const t = (h, min = 0) => new Date(y, m - 1, day, h, min).getTime();
  const late = t(23, 30);
  const nextName = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][(new Date(late).getDay() + 1) % 7];
  out[name] = {
    passed: local(w.parseWhen('9am', t(10))),
    ahead: local(w.parseWhen('9am', t(8))),
    named: [w.parseWhen('tomorrow 9am', late), w.parseWhen(nextName + ' 9am', late)].map(local),
    card: local(w.cardPresets(late).find((c) => c.label === 'Tomorrow 9:00').at),
    tomorrow: ['tomorrow', 'in 3 days'].map((s) => w.whenText(w.parseWhen(s, late), late).startsWith('tomorrow ')),
    hours: (w.parseWhen('1 day', t(10)) - t(10)) / 3600000,
    // A day count with a time is that calendar day, typed at 23:30 and at 0:30 after midnight.
    withTime: local(w.parseWhen('1 day 9am', late)),
    early: local(w.parseWhen('1 day 9am', t(24, 30))),
  };
}
console.log(JSON.stringify(out));`;

/** The calendar day after `ymd` ("2027-03-28" → "2027-03-29"). */
const dayAfter = (ymd: string) => {
  const [y, m, day] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10);
};

test('tomorrow is the next calendar day at that time, also when the clocks change that night', () => {
  for (const [tz, eves] of Object.entries(EVES)) {
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', IN_ZONE], { cwd: import.meta.dirname, env: { ...process.env, TZ: tz, EVES: JSON.stringify(eves) }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(r.stdout);
    for (const [name, [today, next]] of Object.entries(eves)) {
      assert.deepEqual(
        got[name],
        // "9am" after 9: tomorrow 9:00, before 9: today; "tomorrow 9am" and the next day's name at 23:30; the card's
        // Tomorrow 9:00; that night the next day reads "tomorrow", three days on does not; "1 day" stays 24 hours;
        // "1 day 9am" is the next day at 9:00, typed at 0:30 the day after that.
        { passed: `${next} 09:00`, ahead: `${today} 09:00`, named: [`${next} 09:00`, `${next} 09:00`], card: `${next} 09:00`, tomorrow: [true, false], hours: 24, withTime: `${next} 09:00`, early: `${dayAfter(next)} 09:00` },
        `${tz} ${name}`,
      );
    }
  }
});

test('days and parts of the day', () => {
  assert.equal(parseWhen('tomorrow', NOW), d(2026, 11, 21));
  assert.equal(parseWhen('tomorrow morning', NOW), d(2026, 11, 21));
  assert.equal(parseWhen('tomorrow evening', NOW), d(2026, 11, 21, 18));
  assert.equal(parseWhen('tonight', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('this evening', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('evening', NOW), d(2026, 11, 20, 18));
  assert.equal(parseWhen('morning', NOW), d(2026, 11, 21, 9));
  assert.equal(parseWhen('mon', NOW), d(2026, 11, 23));
  assert.equal(parseWhen('monday 3pm', NOW), d(2026, 11, 23, 15));
  assert.equal(parseWhen('fri 9:30', NOW), d(2026, 11, 27, 9, 30));
  assert.equal(parseWhen('next week', NOW), d(2026, 11, 23));
  assert.equal(parseWhen('weekend', NOW), d(2026, 11, 21));
  assert.equal(parseWhen('next month', NOW), d(2026, 12, 1));
  assert.equal(parseWhen('day after tomorrow', NOW), d(2026, 11, 22));
  assert.equal(parseWhen('übermorgen 10', NOW), d(2026, 11, 22, 10));
});

test('explicit times override the default for this part of the day', () => {
  for (const [query, time] of [
    ['this evening at 8pm', d(2026, 11, 20, 20)],
    ['this afternoon at 3:30pm', d(2026, 11, 20, 15, 30)],
  ] as const) {
    assert.equal(parseWhen(query, NOW), time);
    assert.equal(suggestWhen(query, NOW)[0]?.at, time);
  }
  assert.equal(parseWhen('this evening at 25:00', NOW), null);
  assert.deepEqual(suggestWhen('this evening at 25:00', NOW), []);
});

test('times and dates', () => {
  assert.equal(parseWhen('14:00', NOW), d(2026, 11, 20, 14));
  assert.equal(parseWhen('3pm', NOW), d(2026, 11, 20, 15));
  assert.equal(parseWhen('10', NOW), d(2026, 11, 21, 10));
  assert.equal(parseWhen('24.12.', NOW), d(2026, 12, 24));
  assert.equal(parseWhen('24.12. 15', NOW), d(2026, 12, 24, 15));
  assert.equal(parseWhen('1.1.', NOW), d(2027, 1, 1));
  assert.equal(parseWhen('dec 24', NOW), d(2026, 12, 24));
  assert.equal(parseWhen('24 dec 3pm', NOW), d(2026, 12, 24, 15));
  assert.equal(parseWhen('jan 5th', NOW), d(2027, 1, 5));
  assert.equal(parseWhen('2026-12-24 9', NOW), d(2026, 12, 24));
  assert.equal(parseWhen('31.2.', NOW), null);
  assert.equal(parseWhen('banana', NOW), null);
  assert.equal(parseWhen('', NOW), null);
});

test('autocomplete: short forms complete, unclear input lists every reading', () => {
  const labels = (q: string) => suggestWhen(q, NOW).map((s) => s.label);
  assert.deepEqual(suggestWhen('2d', NOW), [{ label: 'In 2 days', at: NOW + 48 * H }]);
  assert.deepEqual(labels('2 da'), ['In 2 days']);
  assert.deepEqual(labels('2'), ['In 2 hours', 'In 2 days', 'In 2 weeks', 'In 2 months', 'In 2 minutes', '2 PM', '2 AM']);
  assert.deepEqual(labels('2 m'), ['In 2 minutes', 'In 2 months']);
  assert.deepEqual(labels('a w'), ['In a week']);
  assert.deepEqual(labels('tom'), ['Tomorrow morning', 'Tomorrow afternoon', 'Tomorrow evening']);
  assert.deepEqual(labels('tom eve'), ['Tomorrow evening']);
  assert.deepEqual(labels('fri 3'), ['Friday 3 PM', 'Friday 3 AM']);
  assert.deepEqual(suggestWhen('fri 3', NOW)[0].at, d(2026, 11, 27, 15));
  assert.deepEqual(labels('next'), ['Next week', 'Next month']);
  assert.deepEqual(labels('next fr'), ['Next Friday']);
  assert.deepEqual(labels('3pm'), ['3 PM']);
  assert.deepEqual(labels('dec 24'), ['Dec 24']);
  assert.deepEqual(labels('banana'), []);
});

test('every suggestion label names the time it sets', () => {
  // "this week" listed "This weekend" twice: the fuzzy row on Saturday, then the exact reading on Monday, whose label
  // was borrowed from the phrase "This weekend" although that phrase means another day.
  const rows = suggestWhen('this week', NOW);
  assert.deepEqual(rows.map((s) => s.label), ['This weekend', 'This week']);
  assert.deepEqual(rows.map((s) => s.at), [d(2026, 11, 21), d(2026, 11, 23)]);
  // A label that parseWhen cannot read back as the same time is a label that lies about the row.
  for (const q of ['this week', 'this we', 'next week', 'tomorrow', 'tom eve', 'fri 3', 'dec 24', '2', 'tonight', 'next fr', 'in 2 hours', '3pm']) {
    for (const s of suggestWhen(q, NOW)) assert.equal(parseWhen(s.label, NOW), s.at, `${q} → ${s.label}`);
  }
});
