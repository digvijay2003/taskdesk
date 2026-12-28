import { test } from "node:test";
import assert from "node:assert/strict";
import { readLoginItem, switchLoginItem, type LoginItemBridge } from "./loginitem.ts";

test("Start at sign-in: no row without the desktop app's bridge, or where this copy cannot start at sign-in (#5582)", async () => {
  assert.equal(await readLoginItem(undefined), null, "a browser or a phone");
  assert.equal(await readLoginItem({ loginItem: async () => ({ on: true }) }), null, "an older desktop app that cannot switch it");
  assert.equal(await readLoginItem({ loginItem: async () => null, setLoginItem: async () => null }), null, "a dev run or the Linux zip");
  assert.equal(await readLoginItem({ loginItem: async () => Promise.reject(new Error("not allowed")), setLoginItem: async () => null }), null);
  assert.equal(await readLoginItem({ loginItem: async () => ({ on: true }), setLoginItem: async () => ({ on: true }) }), true);
  assert.equal(await readLoginItem({ loginItem: async () => ({ on: false }), setLoginItem: async () => ({ on: false }) }), false);
});

test("Start at sign-in: the switch shows what the app answers, not what was asked", async () => {
  let on = true;
  const app: LoginItemBridge = { loginItem: async () => ({ on }), setLoginItem: async (v) => ({ on: (on = v) }) };
  assert.equal(await switchLoginItem(app, false), false);
  assert.equal(on, false);
  assert.equal(await switchLoginItem(app, true), true);
  // The app could not change it (the entry is managed elsewhere): the switch stays as it really is.
  assert.equal(await switchLoginItem({ setLoginItem: async () => ({ on: true }) }, false), true);
  // No switch here (an older app, a copy that cannot start at sign-in): no row, nothing claimed.
  assert.equal(await switchLoginItem(undefined, true), null);
  assert.equal(await switchLoginItem({ setLoginItem: async () => null }, true), null);
  // The app could not write it: the page hears the error and reads the real state again.
  await assert.rejects(() => switchLoginItem({ setLoginItem: async () => Promise.reject(new Error("EACCES")) }, true), /EACCES/);
});
