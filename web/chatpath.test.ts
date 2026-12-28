import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { chatPathOf } from "./chatpath.ts";

// The same cases run on the iPhone (ChatPathTests) and Android (ChatPathTest).
const { cases } = JSON.parse(fs.readFileSync(new URL("./chatpath.cases.json", import.meta.url), "utf8")) as { cases: { text: string; path: string | null; line?: number }[] };

test("chatPathOf: every case of chatpath.cases.json", () => {
  assert.ok(cases.length > 20);
  for (const c of cases) {
    const want = c.path === null ? null : c.line ? { path: c.path, line: c.line } : { path: c.path };
    assert.deepEqual(chatPathOf(c.text), want, JSON.stringify(c.text));
  }
});
