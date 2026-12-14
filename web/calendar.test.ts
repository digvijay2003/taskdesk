import assert from "node:assert/strict";
import { test } from "node:test";
import { dayKey, dayLabel, monthGrid, parseDay, timeOptions } from "./calendar.ts";

test("monthGrid: 6 weeks, Monday first, covers the month", () => {
  const g = monthGrid(new Date(2026, 11, 8)); // December 2026 starts on a Tuesday
  assert.equal(g.length, 42);
  assert.equal(g[0].getDay(), 1);
  assert.equal(dayKey(g[0]), "2026-11-30");
  assert.equal(dayKey(g[1]), "2026-12-01");
});

test("dayLabel: today, tomorrow, yesterday, else a date", () => {
  const now = new Date(2026, 11, 8, 15);
  assert.equal(dayLabel("2026-12-08", now), "Today");
  assert.equal(dayLabel("2026-12-09", now), "Tomorrow");
  assert.equal(dayLabel("2026-12-07", now), "Yesterday");
  assert.match(dayLabel("2026-12-16", now), /16/);
  assert.match(dayLabel("2027-01-05", now), /2027/);
  assert.equal(dayLabel("", now), "");
});

test("timeOptions: half hours, keeps an odd current value", () => {
  const t = timeOptions("");
  assert.equal(t[0], "06:00");
  assert.equal(t.at(-1), "23:30");
  assert.ok(timeOptions("09:15").includes("09:15"));
  assert.equal(timeOptions("09:15").indexOf("09:15"), timeOptions("09:15").indexOf("09:00") + 1);
});

test("parseDay: a YYYY-MM-DD is that calendar day here, in any time zone (not midnight UTC)", () => {
  const d = parseDay("2026-12-14")!;
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2026, 11, 14, 0]);
  assert.equal(parseDay("14.12.2026"), null);
});
