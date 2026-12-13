import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingAdded } from "./optimistic.ts";

test("pendingAdded holds optimistic tasks until the server lists them (#1366)", () => {
  const pending = pendingAdded([{ id: "new1" }, { id: "new2" }], [{ id: "existing" }]);
  assert.equal(pending.has("new1"), true);
  assert.equal(pending.has("new2"), true);
  assert.equal(pending.has("existing"), false);
});

test("pendingAdded drops a task as soon as the server list includes it", () => {
  const pending = pendingAdded([{ id: "new1" }, { id: "new2" }], [{ id: "existing" }, { id: "new1" }]);
  assert.equal(pending.has("new1"), false);
  assert.equal(pending.has("new2"), true);
  assert.equal(pendingAdded([], [{ id: "existing" }]).size, 0);
});
