import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { answerText, answered, emptyPage, isPagedAnswer, pageAnswer, pagesOf, pickOn, type PageState } from "./multiask.ts";

// The same cases run in the phone apps: ios/DreamshiftTests/MultiAskTests.swift and Android's MultiAskTest.
const cases = JSON.parse(fs.readFileSync(new URL("./multiask.cases.json", import.meta.url), "utf8"));

test("pagesOf: the card's own question first, reminders left out (multiask.cases.json)", () => {
  const p = pagesOf(cases.ask);
  assert.deepEqual(
    p.map((x) => ({ question: x.question, labels: x.options.map((o) => o.label), multi: !!x.multi })),
    cases.pages,
  );
});

/** Plays a case: its picks, then the text typed into Other (and, with `again`, Other picked once more). */
function play(c: { page: number; picks: number[]; other?: string; again?: boolean }): PageState {
  const page = pagesOf(cases.ask)[c.page];
  let s = emptyPage();
  for (const i of c.picks) s = pickOn(page, s, i);
  if (c.other !== undefined && s.other !== null) s = { ...s, other: c.other };
  if (c.again) s = pickOn(page, s, -1);
  return s;
}

for (const c of cases.picks)
  test(`pickOn: ${c.name}`, () => {
    const s = play(c);
    const page = pagesOf(cases.ask)[c.page];
    assert.deepEqual(s.picked, c.picked);
    assert.equal(s.other !== null, c.otherOn);
    assert.equal(answered(s), c.answered);
    assert.equal(pageAnswer(page, s), c.answer);
  });

for (const c of cases.answers)
  test(`answerText: ${c.name}`, () => {
    const pages = pagesOf(cases.ask);
    const text = answerText(pages, c.states);
    assert.equal(text, c.text);
    assert.equal(isPagedAnswer(cases.ask, text), true);
  });
