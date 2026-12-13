import assert from "node:assert/strict";
import { test } from "node:test";
import { learnWords } from "./dictlearn.ts";

test("a fixed name is learned", () => {
  assert.deepEqual(learnWords("Schreib Alex Meyerhof bitte", "Schreib Alex Meyerhoff bitte"), ["Meyerhoff"]);
  assert.deepEqual(learnWords("das läuft bei acme corp gut", "das läuft bei AcmeCorp gut"), ["AcmeCorp"]);
  assert.deepEqual(learnWords("der Bug in task desk", "der Bug in Taskdesk"), ["Taskdesk"]);
  assert.deepEqual(learnWords("wir nutzen gpt for o", "wir nutzen GPT-4o"), ["GPT-4o"]);
});

test("rewording, lower-case fixes and a capital at a sentence start teach nothing", () => {
  assert.deepEqual(learnWords("das ist gut", "das ist super"), []);
  assert.deepEqual(learnWords("das ist gut", "das ist gutt"), []);
  assert.deepEqual(learnWords("ok. dann los", "ok. Dann los"), []);
  assert.deepEqual(learnWords("hallo", "hallo"), []);
});

test("a capital at the start of a line teaches nothing, a name inside the line still does", () => {
  assert.deepEqual(learnWords("ok\ndanke dir", "ok\nDanke dir"), []);
  assert.deepEqual(learnWords("erledigt\n\nbeste grüße", "erledigt\n\nBeste grüße"), []);
  assert.deepEqual(learnWords("erledigt\n  danke", "erledigt\n  Danke"), []);
  assert.deepEqual(learnWords("ok\ngrüße an meyerhof", "ok\ngrüße an Meyerhoff"), ["Meyerhoff"]);
});

test("a mostly rewritten text teaches nothing", () => {
  assert.deepEqual(learnWords("ruf Alex morgen an", "Bitte schreib eine lange Mail an Alex mit allen Punkten von heute und morgen Abend"), []);
});

test("at most five words", () => {
  const said = "aa1 bb1 cc1 dd1 ee1 ff1 gg1";
  const now = "aa2 bb2 cc2 dd2 ee2 ff2 gg2";
  assert.equal(learnWords(said, now).length, 5);
});
