import { test } from "node:test";
import assert from "node:assert/strict";
import { opensOnComputer, remoteButton, remoteLine } from "./signinoncomputer.ts";
import { serverText, setLang } from "./i18n.ts";

test("the page opens on the computer by itself only on a server, with the computer online, outside the desktop app", () => {
  const pc = { id: "n1", name: "anns-pc", platform: "windows" };
  assert.equal(opensOnComputer({ server: true, computer: pc, desktop: false }), true);
  assert.equal(opensOnComputer({ server: true, computer: null, desktop: false }), false);
  assert.equal(opensOnComputer({ server: false, computer: pc, desktop: false }), false);
  assert.equal(opensOnComputer({ server: true, computer: pc, desktop: true }), false);
});

test("each state says where the page is and what to do there; Codex shows its code; German too", () => {
  assert.equal(remoteLine("codex", { state: "opening" }, "anns-pc"), "Opening the sign-in page on anns-pc…");
  assert.equal(remoteLine("codex", { state: "open", code: "ABCD-12345" }, "anns-pc"), "The sign-in page is open on anns-pc. Enter this code there:");
  assert.match(remoteLine("codex", { state: "open", code: null }, "anns-pc"), /Finish signing in there/);
  assert.match(remoteLine("antigravity", { state: "open", code: null }, "anns-pc"), /paste the code here/);
  assert.match(remoteLine("openrouter", { state: "open", code: null }, "anns-pc"), /checks the connection automatically/);
  assert.equal(remoteLine("openrouter", { state: "failed", message: "nope" }, "anns-pc"), "nope");
  assert.equal(remoteButton("anns-pc", false), "Open on anns-pc");
  setLang("de");
  try {
    assert.equal(remoteLine("codex", { state: "open", code: "ABCD-12345" }, "anns-pc"), "Die Anmeldeseite ist auf anns-pc offen. Gib dort diesen Code ein:");
    assert.equal(remoteButton("anns-pc", true), "Nochmal auf anns-pc öffnen");
    assert.equal(serverText("anns-pc is offline. Open the sign-in page here instead."), "anns-pc ist offline. Öffne die Anmeldeseite stattdessen hier.");
    assert.equal(serverText("anns-pc did not open it: exit 1"), "anns-pc hat sie nicht geöffnet: exit 1");
  } finally {
    setLang("en");
  }
});
