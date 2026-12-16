import { test } from "node:test";
import assert from "node:assert/strict";
import { endTarget, liveLine, liveName, ofKind } from "./liveaccess.ts";
import type { LiveAccess } from "./api.ts";

const tr = (s: string, v: Record<string, string> = {}) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? `{${k}}`);
const time = () => "14:30";
const rows: LiveAccess[] = [
  { kind: "login", id: "g1", taskId: "t1", taskTitle: "Deploy", what: "logins", name: "github.com", until: 1, by: "phone" },
  { kind: "login", id: "g2", taskId: "t2", taskTitle: "Pay", what: "card", name: "shop.example", amount: "12 EUR" },
  { kind: "account", id: "v1", taskId: "t3", taskTitle: "Mail", what: "write", name: "Outlook (someone@example.com)", until: 1 },
  { kind: "computer", id: "mac_1", taskId: "", taskTitle: "", what: "computer", name: "", scopes: ["shell", "tools"], until: 1, by: "mac" },
  { kind: "computer", id: "mac_2", taskId: "t4", taskTitle: "Build", what: "computer", name: "", scopes: ["session"], once: true },
];

test("each page shows only its kind", () => {
  assert.deepEqual(ofKind(rows, "login").map((a) => a.id), ["g1", "g2"]);
  assert.deepEqual(ofKind(rows, "account").map((a) => a.id), ["v1"]);
  assert.deepEqual(ofKind(rows, "computer").map((a) => a.id), ["mac_1", "mac_2"]);
});

test("⌫ ends the row under the pointer, else the first; nothing on an empty list", () => {
  const logins = ofKind(rows, "login");
  assert.equal(endTarget(logins, "g2")?.id, "g2");
  assert.equal(endTarget(logins, null)?.id, "g1");
  assert.equal(endTarget(logins, "gone")?.id, "g1", "a row that left: the first");
  assert.equal(endTarget([], null), null);
});

test("names and lines say what it opens, for which task, how long and where it was approved", () => {
  assert.equal(liveName(rows[0], tr), "Logins for github.com");
  assert.equal(liveLine(rows[0], tr, time), "Deploy · until 14:30 · approved on the phone");
  assert.equal(liveName(rows[1], tr), "Card for shop.example (12 EUR)");
  assert.equal(liveLine(rows[1], tr, time), "Pay · until it is used");
  assert.equal(liveName(rows[2], tr), "Outlook (someone@example.com) (read and write)");
  assert.equal(liveName(rows[3], tr), "Your computer: commands and files, tools");
  assert.equal(liveLine(rows[3], tr, time), "All chats · until 14:30 · approved on the computer");
  assert.equal(liveLine(rows[4], tr, time), "Build · for one step");
  assert.equal(liveName({ ...rows[2], name: "" }, tr), "A connector that asks you (read and write)");
});
