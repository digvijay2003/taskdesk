import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHAT_MIN, KEY_STEP, PANES, clampWidth, dragWidth, giveOf, keyWidth, readWidth } from "./panes.ts";

test("a drag on the sidebar's right edge widens it to the right, the panel and pane edges to the left", () => {
  assert.equal(dragWidth("side", 268, 268, 300, 900), 300);
  assert.equal(dragWidth("panel", 280, 1000, 950, 900), 330);
  assert.equal(dragWidth("pane", 600, 700, 800, 900), 500);
});

test("limits: own minimum and maximum, and the chat keeps its minimum", () => {
  assert.equal(dragWidth("side", 268, 268, 0, 900), PANES.side.min);
  assert.equal(dragWidth("side", 268, 268, 2000, 2000), PANES.side.max);
  // the chat is 500 wide: the pane may take only 500 - CHAT_MIN more
  assert.equal(dragWidth("pane", 600, 700, 0, 500), 600 + 500 - CHAT_MIN);
  // a chat already below the minimum gives nothing, but a pane never goes below its own minimum
  assert.equal(dragWidth("pane", 600, 700, 0, 300), 600);
  assert.equal(clampWidth("pane", 100, 50), PANES.pane.min);
});

test("arrow keys move the divider the way the arrow points; Shift is ten steps; Home is the minimum", () => {
  assert.equal(keyWidth("side", 268, "ArrowRight", false, 900), 268 + KEY_STEP);
  assert.equal(keyWidth("panel", 280, "ArrowRight", false, 900), 280 - KEY_STEP);
  assert.equal(keyWidth("pane", 600, "ArrowLeft", true, 2000), 600 + 10 * KEY_STEP);
  assert.equal(keyWidth("panel", 400, "Home", false, 900), PANES.panel.min);
  assert.equal(keyWidth("side", 268, "a", false, 900), null);
});

test("kept widths: only sane numbers, clamped", () => {
  assert.equal(readWidth("side", null), null);
  assert.equal(readWidth("side", "abc"), null);
  assert.equal(readWidth("side", "0"), null);
  assert.equal(readWidth("side", "9999"), PANES.side.max);
  assert.equal(readWidth("panel", "300"), 300);
});

test("the docked browser grows with room the sidebar and details panel give, also when the chat has none (#1822)", () => {
  // chat already at its grid minimum (320 < CHAT_MIN), the dock squeezed: before, the drag could not move it at all
  assert.equal(dragWidth("pane", 320, 900, 600, 320), PANES.pane.min);
  const give = giveOf([{ id: "side", width: 300 }, { id: "panel", width: 260 }]);
  assert.equal(give, 300 - PANES.side.min + 260 - PANES.panel.min);
  assert.equal(dragWidth("pane", 320, 900, 600, 320, give), 320 + give);
  assert.equal(dragWidth("pane", 320, 900, 800, 320, give), 420);
  assert.equal(keyWidth("pane", 320, "ArrowLeft", false, 320, give), 320 + KEY_STEP);
  // columns already at (or below) their minimum give nothing
  assert.equal(giveOf([{ id: "side", width: 150 }, { id: "panel", width: PANES.panel.min }]), 0);
});

test("the docked browser's grid columns use the same minimums as the drag (styles.css)", () => {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const rules = css.split("\n").filter((l) => l.includes(".app.with-preview.with-browser") && l.includes("grid-template-columns"));
  assert.ok(rules.length >= 2, "the wide and the narrow layout (Details is a tab of the side panel, so no column of its own)");
  for (const r of rules) assert.match(r, new RegExp(`minmax\\(max\\(${PANES.pane.min}px, min\\(var\\(--pane-w, 0px\\)`), r);
  for (const r of rules.filter((l) => l.includes(".with-panel") && !/ 0 minmax\(300px, 1fr\) 0 /.test(l))) assert.match(r, new RegExp(`minmax\\(${PANES.panel.min}px, min\\(var\\(--panel-w`), r);
  for (const r of rules.filter((l) => l.includes("(--side-w"))) assert.match(r, new RegExp(`minmax\\(${PANES.side.min}px, min\\(var\\(--side-w`), r);
});
