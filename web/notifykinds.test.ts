import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { NOTIFY_KINDS, withKind } from "./notifykinds.ts";

test("the web's kinds are the server's NOTIFY_KINDS, in its order", () => {
  const src = fs.readFileSync(new URL("../server/push.ts", import.meta.url), "utf8");
  const server = /export const NOTIFY_KINDS = \[([^\]]*)\]/.exec(src)?.[1].match(/'([a-z]+)'/g)?.map((s) => s.slice(1, -1));
  assert.deepEqual(NOTIFY_KINDS.map((k) => k.id), server);
});

test("the titles are the phones' labels", () => {
  const ios = fs.readFileSync(new URL("../ios/Dreamshift/Push.swift", import.meta.url), "utf8");
  for (const k of NOTIFY_KINDS) assert.ok(ios.includes(`Kind(id: "${k.id}", title: tr("${k.title}")`), `${k.id}: “${k.title}” as on the iPhone`);
});

test("withKind: one switch changes one kind, the list stays in the server's order", () => {
  assert.deepEqual(withKind([], "todo", false), ["todo"]);
  assert.deepEqual(withKind(["todo"], "question", false), ["question", "todo"]);
  assert.deepEqual(withKind(["question", "todo"], "todo", true), ["question"]);
  assert.deepEqual(withKind(["nonsense"], "done", true), []);
});
