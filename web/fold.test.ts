import { test } from "node:test";
import assert from "node:assert/strict";
import { BUTTON_W, foldLevel } from "./fold.ts";

const bar = { fixed: 200, shown: 9, first: 4, second: 2 };

test("a wide bar shows every button", () => {
  assert.equal(foldLevel(200 + 9 * BUTTON_W, bar), 0);
  assert.equal(foldLevel(1200, bar), 0);
});

test("a narrower bar folds the first group behind ⋯, which takes one place", () => {
  assert.equal(foldLevel(200 + 9 * BUTTON_W - 1, bar), 1);
  assert.equal(foldLevel(200 + 6 * BUTTON_W, bar), 1);
});

test("the pane's minimum width (320px) folds the second group too", () => {
  assert.equal(foldLevel(200 + 6 * BUTTON_W - 1, bar), 2);
  assert.equal(foldLevel(320, bar), 2);
});

test("not laid out yet (a hidden tab): nothing folds until it is measured", () => {
  assert.equal(foldLevel(0, bar), 0);
  assert.equal(foldLevel(Number.NaN, bar), 0);
});

test("nothing to fold: level 0", () => {
  assert.equal(foldLevel(100, { fixed: 200, shown: 3, first: 0, second: 0 }), 0);
});
