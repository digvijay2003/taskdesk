import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import { failureState, kindLabel, nightlyLine, REPORT_CHOICES, trackWarning, updateLine, type CareFailure } from "./care.ts";
import { deviceRows } from "./devices.ts";
import { serverFeed, updateView } from "./updateprogress.ts";

const base: CareFailure = { id: "f_1", at: 1, last: 1, count: 1, kind: "run-failed", task: "t", title: "Mail", text: "Failed: x" };

test("failureState: fixed, repairing, waiting, reported, open", () => {
  assert.deepEqual(failureState({ ...base, fixedAt: 2 }), { text: "Fixed", tone: "ok" });
  assert.equal(failureState({ ...base, fixedAt: 2, report: { at: 3, via: "github" } }).text, "Fixed · reported");
  assert.equal(failureState({ ...base, repair: { state: "started", at: 2 } }).text, "Repairing");
  assert.equal(failureState({ ...base, repair: { state: "queued", at: 2 } }).text, "Repair waits");
  assert.equal(failureState({ ...base, report: { at: 3, via: "private" } }).text, "Reported");
  assert.deepEqual(failureState(base), { text: "Open", tone: "warn" });
  assert.equal(kindLabel("gate-timeout"), "Gate too slow");
});

test("updateLine: failed, off, behind, up to date", () => {
  assert.equal(updateLine({ mode: "server", installed: true, auto: true, state: "failed", message: "git fetch" }).text, "The last update failed: git fetch");
  assert.equal(updateLine({ mode: "server", installed: true, auto: false }).warn, true);
  assert.equal(updateLine({ mode: "server", installed: false }).warn, true);
  assert.equal(updateLine({ mode: "server", installed: true, auto: true, version: { behind: { commits: 3, days: 1, latest: "a", stale: false, checkedAt: 1 } } }).text, "3 changes behind");
  assert.equal(updateLine({ mode: "server", installed: true, auto: true, channel: "stable", state: "current" }).text, "Up to date · automatic · stable");
  assert.equal(updateLine({ mode: "server", installed: true, auto: true, channel: "trunk", state: "current" }).text, "Up to date · automatic · edge");
  assert.match(updateLine({ mode: "computer", version: { behind: { commits: 1, days: 0, latest: "a", stale: false, checkedAt: 1 } } }).text, /1 change behind; this computer/);
});

test("nightlyLine: off, not run yet, the last summary", () => {
  const now = 10 * 3600_000;
  assert.equal(nightlyLine({ available: false, on: false, taskId: null, why: "Your server runs it" }), "Your server runs it");
  assert.equal(nightlyLine({ available: true, on: false, taskId: null }), "Off");
  assert.equal(nightlyLine({ available: true, on: true, taskId: "t" }), "Not run yet; every night at 03:30");
  assert.equal(nightlyLine({ available: true, on: true, taskId: "t", summary: "Up to date; 1 repaired.", summaryAt: now - 5 * 3600_000 }, now), "5 h ago: Up to date; 1 repaired.");
});

test("the report choices: issue first (the default)", () => {
  assert.deepEqual(REPORT_CHOICES.map((c) => c.id), ["issue", "off"]);
});

// The shared cases: the phone apps run the same file (ios CareTests, Android CareTest). Change them together.
const cases = JSON.parse(fs.readFileSync(new URL("./care.cases.json", import.meta.url), "utf8"));
for (const c of cases.state) test(`failureState (cases): ${c.name}`, () => assert.deepEqual(failureState({ ...base, ...c.in }), c.out));
for (const c of cases.kind) test(`kindLabel (cases): ${c.in}`, () => assert.equal(kindLabel(c.in), c.out));
for (const c of cases.update) test(`updateLine (cases): ${c.name}`, () => assert.deepEqual(updateLine(c.in), c.out));
for (const c of cases.nightly) test(`nightlyLine (cases): ${c.name}`, () => assert.equal(nightlyLine(c.in, c.now), c.out));
test("the report choices (cases)", () => assert.deepEqual(REPORT_CHOICES.map((c) => ({ id: c.id, label: c.label })), cases.reports));
// Update settings › Versions (web/devices.ts) and the update's steps (web/updateprogress.ts) on the phones too.
for (const c of cases.devices) test(`deviceRows (cases): ${c.name}`, () => assert.deepEqual(deviceRows(c.in).map(({ key: _k, ...r }) => r), c.out));
for (const c of cases.progress)
  test(`updateView (cases): ${c.name}`, () => {
    const v = updateView(c.in);
    assert.ok(Math.abs(v.percent - c.out.percent) < 0.06, `${v.percent} vs ${c.out.percent}`);
    assert.deepEqual({ ...v, percent: c.out.percent, ...(v.detail === undefined ? { detail: undefined } : {}) }, { ...c.out, ...(c.out.detail === undefined ? { detail: undefined } : {}) });
  });
for (const c of cases.feed)
  test(`serverFeed (cases): ${c.name}`, () => {
    const f = serverFeed(c.in.s, c.in.askedAt, !!c.in.unreachable, c.in.before);
    assert.deepEqual({ phase: f.phase, ...(f.message !== undefined ? { message: f.message } : {}) }, c.out);
  });

test("trackWarning: only when the desktop app is on another channel than the server", () => {
  assert.equal(trackWarning("beta", "beta"), null);
  assert.equal(trackWarning("trunk", "edge"), null);
  assert.equal(trackWarning(undefined, "beta"), null);
  assert.equal(trackWarning("beta", null), null);
  assert.match(trackWarning("beta", "stable")!, /desktop app is on Stable, the server on Beta/);
});
