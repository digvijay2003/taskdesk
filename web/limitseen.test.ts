import assert from "node:assert/strict";
import { test } from "node:test";
import { hasNewLimit, readLimitSeen } from "./limitseen.ts";

test("a limit that still waits after a reload is not new; another chat's limit is", () => {
  assert.equal(hasNewLimit(new Set(["a"]), readLimitSeen(null)), true, "the first hit");
  const stored = JSON.stringify(["a"]);
  assert.equal(hasNewLimit(new Set(["a"]), readLimitSeen(stored)), false, "the same hit after a reload");
  assert.equal(hasNewLimit(new Set(["a", "b"]), readLimitSeen(stored)), true, "a new hit");
  assert.equal(hasNewLimit(new Set(["a"]), readLimitSeen("{broken")), true, "an unreadable value counts as none");
});
