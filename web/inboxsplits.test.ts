// Split inbox (web/inboxsplits.ts): the default splits, where each conversation goes, the person's edits and the check
// of a list the page sends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { addQuerySplit, canRemoveSplit, cleanSplits, currentSplit, defaultSplits, moveSplit, removeSplit, renameSplit, splitLabel, splitLists, splitOf, splitsOf, stepSplit, type InboxSplit } from "./inboxsplits.ts";
import type { InboxThread } from "./inbox-rules.ts";

const now = 1_800_000_000_000;
const sources = [
  { id: "g", channel: "email" },
  { id: "s", channel: "slack" },
];
const th = (id: string, over: Partial<InboxThread> = {}): InboxThread => ({
  id,
  source: "g",
  ext: id,
  people: ["Jane Weber"],
  subject: "Pilot price",
  messages: [{ id: `${id}-1`, from: "Jane Weber", addr: "jane@example.com", at: now - 1000, text: "Can we talk?" }],
  state: "needs",
  updatedAt: now,
  lastAt: now - 1000,
  ...over,
});

test("defaultSplits: Important and Other; a split per other kind of channel only with more than one kind", () => {
  assert.deepEqual(defaultSplits([{ channel: "email" }]).map((s) => s.id), ["important", "other"]);
  assert.deepEqual(defaultSplits([{ channel: "gmail" }, { channel: "email" }]).map((s) => s.id), ["important", "other"]);
  assert.deepEqual(defaultSplits(sources).map((s) => s.id), ["important", "other", "ch-slack"]);
  assert.deepEqual(defaultSplits([]).map((s) => s.id), ["important", "other"]);
});

test("splitsOf: the saved list, with Other added when it is missing; none saved: the defaults", () => {
  assert.deepEqual(splitsOf(null, sources).map((s) => s.id), ["important", "other", "ch-slack"]);
  assert.deepEqual(splitsOf([{ id: "important", kind: "important" }], sources).map((s) => s.id), ["important", "other"]);
});

test("splitLabel: own name, else the default words, the channel's name or the search", () => {
  assert.equal(splitLabel({ id: "important", kind: "important" }), "Important");
  assert.equal(splitLabel({ id: "important", kind: "important" }, (k) => `de:${k}`), "de:Important");
  assert.equal(splitLabel({ id: "ch-slack", kind: "channel", value: "slack" }), "Slack");
  assert.equal(splitLabel({ id: "q", kind: "query", value: "from:github.com" }), "from:github.com");
  assert.equal(splitLabel({ id: "q", kind: "query", value: "from:github.com", name: "GitHub" }), "GitHub");
});

test("splitOf: search and channel splits first (tab order), then Important, then Other", () => {
  const splits: InboxSplit[] = [
    { id: "important", kind: "important" },
    { id: "q1", kind: "query", value: "from:example.com" },
    { id: "ch-slack", kind: "channel", value: "slack" },
    { id: "other", kind: "other" },
  ];
  assert.equal(splitOf(th("a"), splits, sources, now), "q1", "the address counts for from:");
  assert.equal(splitOf(th("b", { messages: [{ id: "m", from: "Bob", at: now, text: "x" }], people: ["Bob"] }), splits, sources, now), "important");
  assert.equal(splitOf(th("c", { state: "fyi", people: ["Bob"], messages: [{ id: "m", from: "Bob", at: now, text: "x" }] }), splits, sources, now), "other");
  assert.equal(splitOf(th("d", { source: "s", people: ["Bob"], messages: [{ id: "m", from: "Bob", at: now, text: "x" }] }), splits, sources, now), "ch-slack");
  // Tab order decides between two splits that both match.
  const swapped = moveSplit(splits, "ch-slack", -1);
  assert.equal(splitOf(th("e", { source: "s" }), swapped, sources, now), "ch-slack");
});

test("splitLists: each open conversation in one split, the agent's groups kept; Done and Later stay out", () => {
  const splits = splitsOf(null, sources);
  const ts = [
    th("fyi", { state: "fyi", lastAt: now - 1 }),
    th("need", { lastAt: now - 5 }),
    th("draft", { state: "draft", lastAt: now - 2 }),
    th("slack", { source: "s", state: "handled" }),
    th("done", { state: "done" }),
    th("later", { snoozeUntil: now + 1000 }),
  ];
  const l = splitLists(ts, splits, sources, now);
  assert.deepEqual(l.get("important")!.map((t) => t.id), ["need", "draft"]);
  assert.deepEqual(l.get("other")!.map((t) => t.id), ["fyi"]);
  assert.deepEqual(l.get("ch-slack")!.map((t) => t.id), ["slack"]);
  // One channel only (the ⌘K channel filter).
  assert.deepEqual(splitLists(ts, splits, sources, now, "s").get("important"), []);
});

test("currentSplit: the picked one, else the first with something in it; stepSplit goes round", () => {
  const splits = splitsOf(null, sources);
  const lists = new Map<string, unknown[]>([["important", []], ["other", [1]], ["ch-slack", []]]);
  assert.equal(currentSplit(splits, "ch-slack", lists).id, "ch-slack");
  assert.equal(currentSplit(splits, "gone", lists).id, "other");
  assert.equal(currentSplit(splits, null, new Map()).id, "important");
  assert.equal(stepSplit(splits, "important", 1), "other");
  assert.equal(stepSplit(splits, "ch-slack", 1), "important");
  assert.equal(stepSplit(splits, "important", -1), "ch-slack");
});

test("edits: add a search split in front of Other, rename, reorder, remove (Other stays)", () => {
  let s = splitsOf(null, [{ channel: "email" }]);
  s = addQuerySplit(s, " from:github.com ", "GitHub", now);
  assert.deepEqual(s.map((x) => x.id), ["important", `q-${now.toString(36)}`, "other"]);
  assert.deepEqual(s[1], { id: `q-${now.toString(36)}`, kind: "query", value: "from:github.com", name: "GitHub" });
  s = addQuerySplit(s, "is:unread", undefined, now);
  assert.equal(s[2].id, `q-${now.toString(36)}-1`);
  s = renameSplit(s, "important", "  Top  ");
  assert.equal(s[0].name, "Top");
  s = renameSplit(s, "important", "");
  assert.equal("name" in s[0], false, "an empty name goes back to the default");
  s = moveSplit(s, "other", -1);
  assert.equal(s[2].id, "other");
  assert.equal(moveSplit(s, "important", -1), s, "nothing left of the first");
  assert.equal(canRemoveSplit({ id: "other", kind: "other" }), false);
  assert.deepEqual(removeSplit(s, "other").map((x) => x.id), s.map((x) => x.id));
  assert.equal(removeSplit(s, "important").length, s.length - 1);
});

test("cleanSplits: checks ids, kinds, names, channels and searches; adds Other", () => {
  const ok = cleanSplits([{ id: "important", kind: "important", name: "  Top   now " }, { id: "q-1", kind: "query", value: " from:github.com " }, { id: "ch-x", kind: "channel", value: "Gmail" }]);
  assert.deepEqual(ok, [
    { id: "important", kind: "important", name: "Top now" },
    { id: "q-1", kind: "query", value: "from:github.com" },
    { id: "ch-x", kind: "channel", value: "email" },
    { id: "other", kind: "other" },
  ]);
  assert.throws(() => cleanSplits("x"), /list/);
  assert.throws(() => cleanSplits([{ id: "A B", kind: "other" }]), /id/);
  assert.throws(() => cleanSplits([{ id: "a", kind: "other" }, { id: "a", kind: "important" }]), /repeated/);
  assert.throws(() => cleanSplits([{ id: "a", kind: "nope" }]), /kind/);
  assert.throws(() => cleanSplits([{ id: "a", kind: "other" }, { id: "b", kind: "other" }]), /only one/);
  assert.throws(() => cleanSplits([{ id: "a", kind: "query", value: "after:2026/01/01" }]), /search/);
  assert.throws(() => cleanSplits([{ id: "a", kind: "channel", value: "" }]), /channel/);
  assert.throws(() => cleanSplits(Array.from({ length: 13 }, (_, i) => ({ id: `q${i}`, kind: "query", value: "x" }))), /at most/);
});
