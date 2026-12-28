import assert from "node:assert/strict";
import { test } from "node:test";
import { behindNotice, UPDATE_COMMAND } from "./behind.ts";

const stale = { commit: "abc", at: 1, behind: { commits: 40, days: 12, latest: "def1234", stale: true, checkedAt: 2 } };
const fresh = { commit: "abc", at: 1, behind: { commits: 2, days: 0, latest: "def1234", stale: false, checkedAt: 2 } };

test("behindNotice: nothing when recent, unknown or already updating", () => {
  assert.equal(behindNotice({ version: fresh, server: true, admin: true, installed: true }), null);
  assert.equal(behindNotice({ version: {}, server: true, admin: true, installed: true }), null);
  assert.equal(behindNotice({ version: null, server: false }), null);
  assert.equal(behindNotice({ version: stale, server: true, admin: true, installed: true, updating: true }), null);
});

test("behindNotice: an admin with the timer gets Update", () => {
  const n = behindNotice({ version: stale, server: true, admin: true, installed: true });
  assert.equal(n?.action, "update");
  assert.equal(n?.title, "This server runs an older Dreamshift");
  assert.equal(n?.meta, "40 changes behind, 12 days older");
});

test("behindNotice: an admin without the timer gets the root command", () => {
  const n = behindNotice({ version: stale, server: true, admin: true, installed: false });
  assert.equal(n?.action, "copy");
  assert.ok(n?.meta.includes(UPDATE_COMMAND));
});

test("behindNotice: with the update timer everyone can update the server now", () => {
  assert.equal(behindNotice({ version: stale, server: true, admin: false, installed: true })?.action, "update");
});

test("behindNotice: without the timer everyone else is told to ask an admin", () => {
  const n = behindNotice({ version: stale, server: true, admin: false, installed: false });
  assert.equal(n?.action, "none");
  assert.match(n!.meta, /ask an admin/);
});

test("behindNotice: on a Mac the computer updates itself", () => {
  const n = behindNotice({ version: { ...stale, behind: { ...stale.behind, commits: 1, days: 1 } }, server: false });
  assert.equal(n?.action, "update");
  assert.equal(n?.title, "This computer runs an older Dreamshift");
  assert.equal(n?.meta, "1 change behind, 1 day older");
});
