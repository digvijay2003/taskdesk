import assert from "node:assert/strict";
import { test } from "node:test";
import { keyName, keyParts } from "./keycap.ts";

test("Mac: modifiers become glyphs, the rest stays text", () => {
  assert.deepEqual(keyParts("⇧S", true), [{ glyph: "keyShift", name: "Shift" }, { text: "S" }]);
  assert.deepEqual(keyParts("⇧⌘,", true), [{ glyph: "keyShift", name: "Shift" }, { glyph: "keyCmd", name: "Command" }, { text: "," }]);
  assert.deepEqual(keyParts("⌥ ⌘ L", true), [{ glyph: "keyOpt", name: "Option" }, { glyph: "keyCmd", name: "Command" }, { text: "L" }]);
  assert.deepEqual(keyParts("esc", true), [{ text: "esc" }]);
  assert.deepEqual(keyParts("↵", true), [{ glyph: "keyReturn", name: "Return" }]);
  assert.equal(keyName(keyParts("⇧⌘K", true)), "Shift Command K");
});

test("Windows and Linux: the words of keys.ts", () => {
  assert.deepEqual(keyParts("⇧⌘K", false), [{ text: "Ctrl+Shift+K" }]);
  assert.deepEqual(keyParts("J", false), [{ text: "J" }]);
});
