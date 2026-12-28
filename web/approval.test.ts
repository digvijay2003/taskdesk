import assert from "node:assert/strict";
import { test } from "node:test";
import { clock, isSameDay } from "./approval.ts";

const AT = new Date(2026, 11, 11, 21, 30).getTime();

test("clock follows the UI language", async () => {
  const { setLang } = await import("./i18n.ts");
  assert.equal(clock(AT, AT), new Date(AT).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  setLang("de");
  try {
    assert.equal(clock(AT, AT), "21:30");
  } finally {
    setLang("en");
  }
});

test("clock names the day of a time that is not today (a request valid until tomorrow, one that ran out days ago)", () => {
  const now = new Date(2026, 11, 11, 15, 0).getTime();
  const at = (d: number, h: number) => new Date(2026, 11, d, h, 0).getTime();
  assert.equal(isSameDay(at(11, 21), now), true);
  assert.equal(isSameDay(at(12, 9), now), false);
  assert.equal(isSameDay(at(8, 9), now), false);
  assert.equal(clock(at(11, 21), now), new Date(at(11, 21)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  // The day and month names follow the system's locale for English (uiLocale), as in the app: not hardcoded.
  const fmt = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(ms);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(clock(at(12, 9), now), /^tomorrow /);
  assert.match(clock(at(15, 9), now), new RegExp(`^${esc(fmt(at(15, 9), { weekday: "short" }))} `));
  assert.match(clock(at(8, 9), now), new RegExp(esc(fmt(at(8, 9), { month: "short" }))));
});

test("non-today approval expiry strings avoid time-only prepositions across en, de, es, fr", async () => {
  const { translate } = await import("./i18n.ts");
  for (const lang of ["en", "de", "es", "fr"] as const) {
    const expired = translate(lang, "The request on {host} expired ({when}). Pick New request below for a fresh one.", { host: "bank.example", when: "tomorrow 09:00" });
    assert.ok(expired.includes("tomorrow 09:00"), `${lang}: ${expired}`);
    assert.doesNotMatch(expired, /\b(at|um|a las|à)\s+tomorrow\b/i, `${lang}: ${expired}`);
    const valid = translate(lang, "valid until {when}", { when: "tomorrow 09:00" });
    assert.ok(valid.includes("tomorrow 09:00"), `${lang}: ${valid}`);
    assert.doesNotMatch(valid, /\bhasta las\s+tomorrow\b/i, `${lang}: ${valid}`);
  }
});
