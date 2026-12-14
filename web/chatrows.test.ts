import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedRows, newRowCache, sameItem } from "./chatrows.ts";
import type { Item } from "./chatitems.ts";

const ev = (id: string) => ({ type: "event", ev: { id, kind: "assistant", text: id, at: 0 } }) as unknown as Item;

test("older rows are reused, the live tail and changed events are drawn again", () => {
  const cache = newRowCache();
  const items = Array.from({ length: 10 }, (_, i) => ev(`e${i}`));
  let drawn: string[] = [];
  const draw = (it: Item) => (drawn.push(it.type === "event" ? it.ev.id : it.id), [it.type === "event" ? it.ev.id : it.id]);
  const o = { slow: ["a"], keep: () => true, tail: 3 };
  const first = cachedRows(cache, items, draw, o);
  assert.equal(drawn.length, 10);
  drawn = [];
  const changed = [...items];
  changed[2] = ev("e2"); // a new object for the same event: drawn again
  const second = cachedRows(cache, changed, draw, o);
  assert.deepEqual(drawn, ["e2", "e7", "e8", "e9"]);
  assert.equal(second[0], first[0]);
  assert.notEqual(second[2], first[2]);
});

test("a change of the shared settings draws every row again; keep=false never reuses", () => {
  const cache = newRowCache();
  const items = Array.from({ length: 6 }, (_, i) => ev(`e${i}`));
  let n = 0;
  const draw = () => [n++];
  cachedRows(cache, items, draw, { slow: [1], keep: () => true, tail: 0 });
  n = 0;
  cachedRows(cache, items, draw, { slow: [2], keep: () => true, tail: 0 });
  assert.equal(n, 6);
  n = 0;
  cachedRows(cache, items, draw, { slow: [2], keep: (it) => it.type === "event" && it.ev.id !== "e1", tail: 0 });
  assert.equal(n, 1);
});

test("tool groups match by their tools", () => {
  const t = [{ id: "t1" }, { id: "t2" }] as never[];
  assert.ok(sameItem({ type: "tools", id: "g", tools: t }, { type: "tools", id: "g", tools: [...t] }));
  assert.ok(!sameItem({ type: "tools", id: "g", tools: t }, { type: "tools", id: "g", tools: [t[0]] }));
});

test("an older row whose own time label moved on is drawn again (#2351)", () => {
  const cache = newRowCache();
  const items = [ev("old"), ev("new")];
  let label = "now";
  let drawn: string[] = [];
  const draw = (it: Item) => (drawn.push(it.type === "event" ? it.ev.id : it.id), [label]);
  const o = { slow: [], keep: () => true, tail: 1, stamp: () => label };
  cachedRows(cache, items, draw, o);
  drawn = [];
  cachedRows(cache, items, draw, o);
  assert.deepEqual(drawn, ["new"], "same label: the older row is reused");
  label = "1h";
  drawn = [];
  cachedRows(cache, items, draw, o);
  assert.deepEqual(drawn, ["old", "new"]);
});
