import { test } from "node:test";
import assert from "node:assert/strict";
import { byPerson, input, newTrace, note, traceText, verdict } from "./scrolldiag.ts";

test("a chat at its bottom is not reported", () => {
  const t = newTrace(0);
  assert.equal(verdict(t, true, 0, 2000), null);
  assert.equal(verdict(t, true, 4, 2000), null);
  assert.equal(verdict(t, false, 3, 2000), null);
});

test("a chat that let go of its bottom names what made it", () => {
  const t = newTrace(1000);
  note(t, 1200.4, "size", { top: 0, max: 5000.6, stick: true });
  note(t, 1300, "leave", { prev: 4000, top: 3000, max: 5000, person: false });
  assert.equal(verdict(t, false, 2000, 3000), "Chat stands away from its bottom (leave)");
  note(t, 1400, "card", { to: 100 });
  assert.equal(verdict(t, false, 2000, 3000), "Chat stands away from its bottom (card)");
  assert.equal(verdict(newTrace(0), false, 50, 2000), "Chat stands away from its bottom (let go)");
  assert.equal(verdict(newTrace(0), true, 50, 2000), "Chat stands away from its bottom (follows but not down)");
});

test("the person's own scroll is theirs, also when they scrolled earlier in the chat", () => {
  const t = newTrace(0);
  input(t, 100, "wheel");
  assert.equal(byPerson(t, 900), true);
  note(t, 900, "leave", { person: byPerson(t, 900) });
  assert.equal(verdict(t, false, 2000, 3000), null);
  // Later the chat follows again and lets go by itself, long after that scroll: reported.
  assert.equal(byPerson(t, 5000), false);
  note(t, 5000, "leave", { person: byPerson(t, 5000) });
  assert.equal(verdict(t, false, 2000, 6000), "Chat stands away from its bottom (leave)");
});

test("a chat that follows but is not down: only without the person's input just now", () => {
  const t = newTrace(0);
  input(t, 1000, "keydown");
  assert.equal(verdict(t, true, 300, 1500), null);
  assert.equal(verdict(t, true, 300, 6000), "Chat stands away from its bottom (follows but not down)");
});

test("one report per open", () => {
  const t = newTrace(0);
  t.sent = true;
  assert.equal(verdict(t, false, 900, 2000), null);
});

test("input is noted once per burst", () => {
  const t = newTrace(0);
  for (let i = 0; i < 30; i++) input(t, 100 + i * 16, "wheel");
  assert.equal(t.entries.filter((e) => e.ev === "input").length, 1);
  input(t, 3000, "wheel");
  assert.equal(t.entries.filter((e) => e.ev === "input").length, 2);
});

test("the trace is numbers in lines, times from the open, rounded", () => {
  const t = newTrace(1000);
  note(t, 1200.4, "size", { top: 10.6, stick: true });
  assert.equal(traceText(t, { gap: 900 }), "gap=900\nt=200 ev=size top=11 stick=true");
});

test("a long trace keeps how the chat opened and the newest entries", () => {
  const t = newTrace(0);
  for (let i = 0; i < 200; i++) note(t, i, "size", { i });
  assert.equal(t.entries.length, 80);
  assert.equal(t.entries[0].i, 0);
  assert.equal(t.entries[19].i, 19);
  assert.equal(t.entries[20].i, 140);
  assert.equal(t.entries.at(-1)?.i, 199);
});

test("an oversized report keeps recent events as well as the opening", () => {
  const t = newTrace(0);
  for (let i = 0; i < 100; i++) note(t, i, "size", { top: i, max: 123456, ch: 1200, stick: true, prev: 123400, up: false });
  note(t, 100, "leave", { top: 240, max: 123456, person: false });
  const report = traceText(t, { gap: 123216 });
  assert.ok(report.length <= 3900);
  assert.match(report, /^gap=123216\nt=0 ev=size /);
  assert.match(report, /\nt=100 ev=leave top=240 max=123456 person=false$/);
});
