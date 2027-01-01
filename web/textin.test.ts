import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseNumber, plainInput, slashDraft, triggerAt } from "./textin.ts";

const cases = JSON.parse(fs.readFileSync(new URL("./textin.cases.json", import.meta.url), "utf8"));

for (const c of cases.plain) test(`plainInput ${c.in} (${c.why})`, () => assert.equal(plainInput(c.in), c.out));
for (const c of cases.number) test(`parseNumber ${JSON.stringify(c.in)}`, () => assert.equal(parseNumber(c.in), c.out));
for (const c of cases.trigger) test(`triggerAt ${c.text} ${c.sign} (${c.why})`, () => assert.deepEqual(triggerAt(c.text, c.text.length, c.sign, c.max), c.out));
for (const c of cases.slash) test(`slashDraft ${JSON.stringify(c.in)}`, () => assert.equal(slashDraft(c.in), c.out));

test("spaces: every code point JavaScript's \\s matches, no more", () => {
  const got: string[] = [];
  for (let c = 0; c <= 0xffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    if (/\s/.test(String.fromCharCode(c))) got.push(c.toString(16).toUpperCase().padStart(4, "0"));
  }
  assert.deepEqual(got, cases.spaces);
});
