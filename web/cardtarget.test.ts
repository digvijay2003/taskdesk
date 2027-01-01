// The reply box and a card's form (cardtarget.ts, docs/cards.md "Form"): a value typed for a field goes with the form,
// the message that waited in the box before the form came in never does. The pure rules run web/cardtarget.cases.json,
// as iPhone DockTests and Android CardTargetTest do.
import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as { window?: unknown }).window ??= new EventTarget();
const { carriedHad, cardTarget, fieldText, holdsMessage, holdsMessageIn, registerDraft, setCardTarget, setTargetDraft, takeFieldDraft } = await import("./cardtarget.ts");
const { readFileSync } = await import("node:fs");

type T = { card: string; field?: number; had?: string } | null;
const cases = JSON.parse(readFileSync(new URL("./cardtarget.cases.json", import.meta.url), "utf8")) as {
  carry: { name: string; prev: T; target: NonNullable<T>; box: string; had: string | null }[];
  fieldText: { name: string; target: T; box: string; text: string | null }[];
  holdsMessage: { name: string; target: T; box: string; holds: boolean }[];
};

test("the shared cases (web/cardtarget.cases.json, also run by the iPhone and Android)", () => {
  for (const c of cases.carry) assert.equal(carriedHad(c.prev, c.target, c.box) ?? null, c.had, c.name);
  for (const c of cases.fieldText) assert.equal(fieldText(c.target, c.box), c.text, c.name);
  for (const c of cases.holdsMessage) assert.equal(holdsMessageIn(c.target, c.box), c.holds, c.name);
});

test("setCardTarget keeps the card's own object as it gave it", () => {
  const given = { task: "t2", card: "form", field: 0, label: "", send: async () => true as const };
  registerDraft("t2", { get: () => "hi", clear: () => {}, put: () => {}, focus: () => {} });
  setCardTarget(given, { focus: false });
  assert.equal("had" in given, false);
  assert.equal(cardTarget("t2")?.had, "hi");
});

test("a form never takes the message that waited in the reply box, and takes what was typed for its field", () => {
  const box = { text: "Also export March" };
  registerDraft("t", { get: () => box.text, clear: () => void (box.text = ""), put: (t) => void (box.text = t), set: (t) => void (box.text = t), focus: () => {} });
  const at = (field: number) => setCardTarget({ task: "t", card: "form", field, label: "", send: async () => true }, { focus: false });
  at(0);
  assert.equal(takeFieldDraft("t", "form"), null);
  assert.equal(holdsMessage("t"), true);
  // The next field (Enter in a row) does not write its value over the message either.
  at(1);
  setTargetDraft("t", "old value");
  assert.equal(box.text, "Also export March");
  assert.equal(takeFieldDraft("t", "form"), null);
  // Typed for the field since: it is the field's value and leaves the box.
  box.text = " 553127 ";
  assert.equal(holdsMessage("t"), false);
  assert.deepEqual(takeFieldDraft("t", "form"), { field: 1, text: "553127" });
  assert.equal(box.text, "");
});
