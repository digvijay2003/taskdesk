import { test } from "node:test";
import assert from "node:assert/strict";
import { needsSwitch, nextRun, promptFor, switchDone, switchNotice, switchSteps, type SwitchComputer } from "./bindswitch.ts";

const mac = (o: Partial<SwitchComputer> = {}): SwitchComputer => ({ host: "hanas-mac", mac: "n1", online: true, linked: true, toShare: 0, bound: false, onlyHere: 0, platform: "mac", canBind: true, ...o });

test("needsSwitch: a Mac whose helper can bind and whose key is in the file", () => {
  assert.equal(needsSwitch(mac()), true);
  assert.equal(needsSwitch(mac({ bound: true })), false, "bound already");
  assert.equal(needsSwitch(mac({ canBind: false })), false, "an older Dreamshift there (no logins-bind) or offline");
  assert.equal(needsSwitch(mac({ platform: "windows" })), false, "Windows keys are never bound");
  assert.equal(needsSwitch(mac({ platform: "linux" })), false);
  assert.equal(needsSwitch(mac({ platform: undefined })), true, "missing platform = a Mac");
});

test("promptFor: only on that computer, once per start", () => {
  const here = mac({ here: true });
  assert.equal(promptFor({ computers: [here], viewerKnown: true, desktopMac: true, later: [] }), here);
  assert.equal(promptFor({ computers: [here], viewerKnown: true, desktopMac: true, later: ["n1"] }), null, "Later: not again in this start");
  assert.equal(promptFor({ computers: [mac()], viewerKnown: true, desktopMac: true, later: [] }), null, "another device: no dialog");
  assert.equal(promptFor({ computers: [mac({ here: true, bound: true })], viewerKnown: true, desktopMac: true, later: [] }), null, "switched already");
});

test("promptFor: the desktop app on a Mac stands in when the server cannot tell the device", () => {
  const one = mac();
  assert.equal(promptFor({ computers: [one], viewerKnown: false, desktopMac: true, later: [] }), one);
  assert.equal(promptFor({ computers: [one], viewerKnown: false, desktopMac: false, later: [] }), null, "a browser: only the notice");
  assert.equal(promptFor({ computers: [one, mac({ mac: "n2", host: "office-mac" })], viewerKnown: false, desktopMac: true, later: [] }), null, "two Macs: which one is unknown");
  assert.equal(promptFor({ computers: [one, mac({ mac: "n2", host: "office-mac" })], viewerKnown: false, desktopMac: true, later: ["n1"] }), null, "Later on one does not pick the other");
});

test("switchNotice: stays until switched; Switch now only on that computer or where the device is unknown", () => {
  assert.equal(switchNotice([mac({ bound: true })], true), null);
  assert.deepEqual(switchNotice([mac({ here: true })], true), { computer: mac({ here: true }), act: true });
  assert.equal(switchNotice([mac()], true)?.act, false, "elsewhere: open Dreamshift on that computer");
  assert.equal(switchNotice([mac()], false)?.act, true);
  const two = [mac({ mac: "a", host: "a" }), mac({ mac: "b", host: "b", here: true })];
  assert.equal(switchNotice(two, true)?.computer.host, "b", "this computer first");
});

test("switchSteps: nothing only here, a linked phone: bind now, then pair again", () => {
  let s = switchSteps(mac(), true);
  assert.deepEqual(s.map((x) => x.state), ["done", "now", "next"]);
  assert.equal(nextRun(s), "bind");
  // After the new key the phone is no longer linked (the new key is not the one its pairing covered).
  s = switchSteps(mac({ bound: true, linked: false }), true);
  assert.deepEqual(s.map((x) => x.state), ["done", "done", "now"]);
  assert.equal(nextRun(s), null, "pairing is the person's step on the phone");
  assert.equal(switchDone(s), false);
  s = switchSteps(mac({ bound: true, linked: true }), true);
  assert.equal(switchDone(s), true);
});

test("switchSteps: vaults only here go to the phone first", () => {
  const s = switchSteps(mac({ onlyHere: 2, toShare: 2 }), true);
  assert.deepEqual(s.map((x) => x.state), ["now", "next", "next"]);
  assert.equal(s[0].n, 2);
  assert.equal(nextRun(s), "give");
});

test("switchSteps: vaults only here without a phone, or not linked, or offline: blocked with the reason", () => {
  assert.deepEqual(switchSteps(mac({ onlyHere: 1 }), false)[0], { id: "give", state: "blocked", why: "no-phone", n: 1 });
  assert.equal(switchSteps(mac({ onlyHere: 1, linked: false }), true)[0].why, "not-linked");
  assert.equal(switchSteps(mac({ onlyHere: 1, online: false }), true)[0].why, "offline");
  assert.equal(switchSteps(mac({ online: false }), true)[1].why, "offline");
  assert.equal(nextRun(switchSteps(mac({ onlyHere: 1 }), false)), null);
  assert.equal(switchSteps(mac({ onlyHere: 1 }), false)[2].state, "next", "the phone comes first, so pairing is ahead, not skipped");
});

test("switchSteps: no phone and nothing only here: bind, nothing to pair", () => {
  let s = switchSteps(mac({ linked: false }), false);
  assert.deepEqual(s.map((x) => x.state), ["done", "now", "skip"]);
  s = switchSteps(mac({ linked: false, bound: true }), false);
  assert.equal(switchDone(s), true);
});

test("shownSteps and phoneTurn: no empty vault step; the phone is told once pairing waits", async () => {
  const { shownSteps, phoneTurn } = await import("./bindswitch.ts");
  const none = switchSteps(mac({ bound: true, linked: false }), true);
  assert.deepEqual(shownSteps(none).map((s) => s.id), ["bind", "pair"], "nothing to move: no vault step");
  assert.equal(phoneTurn(none), true);
  const some = switchSteps(mac({ onlyHere: 2 }), true);
  assert.deepEqual(shownSteps(some).map((s) => s.id), ["give", "bind", "pair"]);
  assert.equal(phoneTurn(some), false, "the vaults and the key come first");
  assert.equal(phoneTurn(switchSteps(mac({ bound: true, linked: true }), true)), false, "linked: done");
});

test("resume after Touch ID only until the phone signs the replacement", () => {
  const waiting = mac({ bound: true, switchKey: true, linked: false });
  assert.equal(needsSwitch(waiting), true);
  assert.equal(nextRun(switchSteps(waiting, true)), null);
  assert.equal(switchSteps(waiting, true).at(-1)?.state, "now");
  assert.equal(needsSwitch({ ...waiting, linked: true }), false);
  assert.equal(needsSwitch({ ...waiting, switchKey: false }), false);
});
