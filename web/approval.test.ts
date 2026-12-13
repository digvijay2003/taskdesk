import assert from "node:assert/strict";
import { test } from "node:test";
import { clock } from "./approval.ts";

const AT = new Date(2026, 11, 11, 21, 30).getTime();

test("clock follows the UI language", async () => {
  const { setLang } = await import("./i18n.ts");
  assert.equal(clock(AT), new Date(AT).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
  setLang("de");
  try {
    assert.equal(clock(AT), "21:30");
  } finally {
    setLang("en");
  }
});
