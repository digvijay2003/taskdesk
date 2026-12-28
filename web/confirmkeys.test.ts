import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { confirmsByKey } from "./confirmkeys.ts";

const k = (key: string, mod: Partial<{ metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mod });

test("a stay dialog: Enter or ⌘↵ confirms, Esc and other keys never do", () => {
  assert.equal(confirmsByKey(k("Enter"), false), true);
  assert.equal(confirmsByKey(k("Enter", { metaKey: true }), false), true);
  assert.equal(confirmsByKey(k("Enter", { ctrlKey: true }), false), true);
  assert.equal(confirmsByKey(k("Escape"), false), false);
  assert.equal(confirmsByKey(k("Enter", { shiftKey: true }), false), false);
  assert.equal(confirmsByKey(k("Enter", { altKey: true }), false), false);
  assert.equal(confirmsByKey(k("x"), false), false);
});

test("Enter on a focused button is that button's own click; ⌘↵ still confirms", () => {
  assert.equal(confirmsByKey(k("Enter"), true), false);
  assert.equal(confirmsByKey(k("Enter", { metaKey: true }), true), true);
});

test("Finish later in the server phase asks first, and the setup's key handlers leave the dialog its keys", () => {
  const onb = readFileSync(new URL("./Onboarding.tsx", import.meta.url), "utf8");
  assert.match(onb, /laterDoes === 'pause' \? \(\) => void askPause\(\)/);
  assert.match(onb, /title: tr\('Finish setup later\?'\)[^\n]*cancel: tr\('Keep going'\), stay: true/);
  assert.match(onb, /if \(inOverlay\(e\)\) return;/);
  assert.match(readFileSync(new URL("./ServerWizard.tsx", import.meta.url), "utf8"), /if \(inOverlay\(e\)\) return;\s*e\.stopPropagation\(\);/);
});
