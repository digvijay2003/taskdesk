import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chatWentOn } from "../shared/items/chatwenton.ts";
import { makeHistory, quiet, quote, record, recordCant, history, samePick, undoable, undoLast, undoNewChat, UNDO_MAX } from "./undo.ts";
import { FORKED_FROM, forkedFromNote } from "../shared/items/noteitem.ts";
import { clip } from "../shared/text/clip.ts";

test("undo: Z takes steps back newest first, many in a row", async () => {
  const h = makeHistory();
  const back: string[] = [];
  for (const n of ["a", "b", "c", "d", "e"]) h.push({ what: `Archived ${n}`, undo: () => back.push(n) });
  for (let i = 0; i < 5; i++) assert.equal((await undoLast(h)).ok, true);
  assert.deepEqual(back, ["e", "d", "c", "b", "a"]);
  assert.deepEqual(await undoLast(h), { ok: null, text: "Nothing to undo." });
});

test("undo: keeps the newest UNDO_MAX steps", () => {
  const h = makeHistory();
  for (let i = 0; i < UNDO_MAX + 20; i++) h.push({ what: String(i), undo: () => {} });
  assert.equal(h.size(), UNDO_MAX);
  assert.equal(h.list()[0].what, "20");
  assert.equal(h.peek()?.what, String(UNDO_MAX + 19));
});

test("undo: a step that cannot be undone says why, and the next Z goes on before it", async () => {
  const h = makeHistory();
  let undone = false;
  h.push({ what: "Archived x", undo: () => (undone = true) });
  h.push({ what: "Sent a message", cant: "The agent already read it." });
  const r = await undoLast(h);
  assert.equal(r.ok, false);
  assert.match(r.text, /^Can't undo: Sent a message\. The agent already read it\./);
  assert.equal((await undoLast(h)).ok, true);
  assert.equal(undone, true);
});

test("undo: an inverse that fails shows its reason", async () => {
  const h = makeHistory();
  h.push({ what: "Renamed", undo: () => Promise.reject(new Error("Offline")) });
  assert.deepEqual(await undoLast(h), { ok: false, text: "Can't undo: Renamed. Offline" });
  h.push({ what: "Renamed", undo: () => { throw new Error("Gone"); } });
  assert.deepEqual(await undoLast(h), { ok: false, text: "Can't undo: Renamed. Gone" });
});

test("undo: an undo and quiet() record nothing", async () => {
  history.clear();
  record("Toggle", () => record("Toggle again", () => {}));
  assert.equal(history.size(), 1);
  await undoLast();
  assert.equal(history.size(), 0, "the inverse's own record is muted");
  quiet(() => recordCant("x", "y"));
  assert.equal(history.size(), 0);
});

test("undoable: the step goes when the action fails; the inverse gets the result", async () => {
  history.clear();
  await assert.rejects(undoable("Added", () => Promise.reject(new Error("no")), () => {}));
  assert.equal(history.size(), 0);
  let got = "";
  await undoable("Added", () => Promise.resolve("id1"), (id) => (got = id));
  assert.equal(history.size(), 1);
  await undoLast();
  assert.equal(got, "id1");
});

test("undoable: Z before the action finishes leaves it available to undo later", async () => {
  history.clear();
  let done: (v: string) => void = () => {};
  let undone = "";
  const p = undoable("Created", () => new Promise<string>((r) => (done = r)), (id) => (undone = id));
  const r = await undoLast();
  assert.equal(r.ok, false);
  done("x");
  await p;
  assert.equal((await undoLast()).ok, true);
  assert.equal(undone, "x");
});

test("quote: short, one line", () => {
  assert.equal(quote("Fix\n the  login"), "“Fix the login”");
  assert.equal(quote(""), "it");
  assert.equal(quote("x".repeat(50), 10), `“${"x".repeat(9)}…”`);
  // A title cut at the limit keeps a whole emoji: half a surrogate is invalid text for the toast.
  assert.equal(quote(`${"a".repeat(38)}📅tail`), `“${"a".repeat(38)}…”`);
});

test("chatWentOn: every case of web/undo.cases.json (the phones run the same)", () => {
  const file = JSON.parse(readFileSync(new URL("./undo.cases.json", import.meta.url), "utf8"));
  assert.equal(file.forkedFrom, FORKED_FROM);
  assert.ok(file.cases.length > 5);
  for (const c of file.cases) assert.equal(chatWentOn(c.chat), c.wentOn, c.name);
  for (const c of file.clip) assert.equal(clip(c.text, c.max), c.out, c.name);
  // A fork of a chat with no title, before a message with no text: the server still sets the key (forkedFromNote).
  assert.equal(chatWentOn([{ kind: "user" }, { kind: "assistant" }, forkedFromNote("", "")]), false);
});

test("undoNewChat: Z on a new chat deletes it without new steps, and refuses once it has work", async () => {
  history.clear();
  const done: string[] = [];
  // Like web/api.ts: each call records its own step when it starts (undoapi.ts withUndo).
  const calls = (chat: { kind: string }[]) => ({
    events: async () => chat,
    action: async (id: string, a: "undo-create") => {
      recordCant(a, "the api's own step");
      done.push(`${a} ${id}`);
    },
  });
  const removeChat = async (id: string, call: () => Promise<void>) => {
    done.push(`remove ${id}`);
    await call();
  };
  record("Started the new chat", async () => {
    await Promise.resolve();
    await undoNewChat("t1", calls([{ kind: "user" }]), removeChat);
  });
  assert.equal((await undoLast()).ok, true);
  assert.deepEqual(done, ["remove t1", "undo-create t1"]);
  assert.equal(history.size(), 0, "no Stopped the agent or Deleted a chat step");
  await assert.rejects(undoNewChat("t2", calls([{ kind: "user" }, { kind: "assistant" }]), removeChat), /has work in it now/);
  assert.deepEqual(done, ["remove t1", "undo-create t1"]);
});

test("undo: a setting picked with the value it has already records no step (samePick)", () => {
  const cap = { fiveHour: 80, sevenDay: null };
  assert.equal(samePick(cap, { fiveHour: 80, sevenDay: null }), true);
  assert.equal(samePick({ fiveHour: 80 }, { fiveHour: 80, sevenDay: null }), true, "a cap never set equals one that is off");
  assert.equal(samePick(cap, { fiveHour: 90, sevenDay: null }), false);
  // A care switch compares only the field it sends.
  assert.equal(samePick({ repair: true }, { repair: true }), true);
  assert.equal(samePick({ nightly: false }, { nightly: true }), false);
  assert.equal(samePick(null, { nightly: true }), false, "nothing known yet: send it");
});
