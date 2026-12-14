import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { atBottom, cardTop, newSince, pillText, seenUpTo } from "./chatscroll.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./chatscroll.cases.json", import.meta.url), "utf8"));

for (const c of cases.atBottom)
  test(`atBottom: ${c.name}`, () => assert.equal(atBottom(c.scrollHeight, c.scrollTop, c.clientHeight), c.want));

for (const c of cases.newSince) test(`newSince: ${c.name}`, () => assert.equal(newSince(c.events, c.seen), c.want));

for (const c of cases.pillText) test(`pillText: ${c.n}`, () => assert.equal(pillText(c.n), c.want));

for (const c of cases.cardTop)
  test(`cardTop: ${c.name}`, () => assert.equal(cardTop(c.offsetTop, c.height, c.clientHeight), c.want));

test("older messages that load in above are not new (a chat opened with only its end, chattail.ts)", () => {
  const all = ["a", "b", "c", "d"].map((id) => ({ id, kind: "assistant" }));
  const end = all.slice(2);
  const last = end[end.length - 1].id;
  assert.equal(newSince(all, seenUpTo(all, last)), 0);
  assert.equal(newSince([...all, { id: "e", kind: "assistant" }], seenUpTo([...all, { id: "e" }], last)), 1);
});
