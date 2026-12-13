import { test } from "node:test";
import assert from "node:assert/strict";
import { keyLine, keyStep, offerChoice } from "./claudefromcomputer.ts";
import { setLang } from "./i18n.ts";
import type { ClaudeKeyView } from "./api.ts";

const view = (o: Partial<ClaudeKeyView>): ClaudeKeyView => ({ id: "f1", state: "waiting", computer: "anns-pc", platform: "windows", url: null, email: null, line: "waiting", message: "", detail: null, at: 0, ...o });

test("the offer names the computer and the account, and says who does what", () => {
  const o = offerChoice({ computer: { id: "n1", name: "anns-pc", platform: "windows" }, email: "ann@example.com" });
  assert.equal(o.label, "Use Claude from anns-pc");
  assert.equal(o.go, "Use Claude from anns-pc");
  assert.match(o.note, /signed in to Claude Code on anns-pc as ann@example.com/);
  assert.match(o.note, /you confirm once in the browser on anns-pc/);
  assert.doesNotMatch(offerChoice({ computer: { id: "n1", name: "anns-pc", platform: "mac" }, email: null }).note, / as /);
});

test("each state: a code field only with a paste link, Try again after a failure, done once the key is here", () => {
  assert.deepEqual(keyStep(null), { busy: true, code: false, retry: false, done: false });
  assert.deepEqual(keyStep(view({})), { busy: true, code: false, retry: false, done: false }, "Windows: the click in the browser only");
  assert.deepEqual(keyStep(view({ platform: "mac", url: "https://claude.com/x" })), { busy: true, code: true, retry: false, done: false });
  assert.deepEqual(keyStep(view({ state: "code-sent", url: "https://claude.com/x", line: "codeSent" })), { busy: true, code: false, retry: false, done: false });
  assert.deepEqual(keyStep(view({ state: "failed", line: "ended" })), { busy: false, code: false, retry: true, done: false });
  assert.deepEqual(keyStep(view({ state: "done", line: "done", email: "ann@example.com" })), { busy: false, code: false, retry: false, done: true });
  assert.equal(keyLine(view({})), "Allow it on anns-pc, then click Authorize in the browser that opens there.");
  assert.equal(keyLine(view({ state: "done", line: "done", email: "ann@example.com" })), "Done. Your agents here use Claude as ann@example.com.");
  assert.match(keyLine(view({ state: "failed", line: "refused" })), /^anns-pc did not run it/);
});

test("every line has German", () => {
  setLang("de");
  try {
    const lines = ["waiting", "codeSent", "saving", "done", "noClaude", "ended", "refused", "slow", "cancelled", "saveFailed"] as const;
    for (const line of lines) {
      const de = keyLine(view({ line, email: "ann@example.com" }));
      setLang("en");
      const en = keyLine(view({ line, email: "ann@example.com" }));
      setLang("de");
      assert.notEqual(de, en, line);
    }
    assert.notEqual(offerChoice({ computer: { id: "n1", name: "x", platform: "mac" }, email: null }).note, "");
  } finally {
    setLang("en");
  }
});
