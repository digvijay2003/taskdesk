import { test } from "node:test";
import assert from "node:assert/strict";
import { langList, scoreLang, suggestLangs, type LangRow } from "./langsearch.ts";

const rows: LangRow[] = [
  { code: "de", name: "German", native: "Deutsch" },
  { code: "mi", name: "Māori", native: "Māori" },
  { code: "fr", name: "French", native: "Français" },
  { code: "ms", name: "Malay", native: "Melayu" },
  { code: "ml", name: "Malayalam", native: "മലയാളം" },
  { code: "en", name: "English", native: "English" },
];

test("scoreLang: native names, codes and accents match", () => {
  assert.equal(scoreLang(rows[0], "deu"), 2);
  assert.equal(scoreLang(rows[0], "de"), 0);
  assert.equal(scoreLang(rows[1], "maori"), 0);
  assert.equal(scoreLang(rows[2], "francais"), 0);
  assert.equal(scoreLang(rows[0], "xyz"), -1);
});

test("langList: query puts name starts first, then A–Z", () => {
  assert.deepEqual(langList(rows, "mala", []).rest.map((r) => r.code), ["ms", "ml"]);
  assert.deepEqual(langList(rows, "ma", []).rest.map((r) => r.code), ["ms", "ml", "mi"]);
});

test("langList: no query shows the suggested ones first", () => {
  const l = langList(rows, "", ["fr", "en"]);
  assert.deepEqual(l.suggested.map((r) => r.code), ["fr", "en"]);
  assert.deepEqual(l.rest.map((r) => r.code), ["de", "ms", "ml", "mi"]);
});

test("suggestLangs: browser languages first, only offered ones", () => {
  assert.deepEqual(suggestLangs(["de", "fr", "en", "es"], ["fr-CH", "de"]), ["fr", "de", "en", "es"]);
  assert.deepEqual(suggestLangs(["it"], ["xx"]), ["it"]);
});
