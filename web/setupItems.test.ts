import { test } from "node:test";
import assert from "node:assert/strict";
import type { SetupChecklist, SetupItemView } from "./api.ts";
import { SETUP_BOX_DAYS, nextOpen, progress, progressLine, railGroups, setupBoxShown, showSetup, stateLine, withBrowser } from "./setupItems.ts";

const item = (id: string, state: SetupItemView["state"], extra: Partial<SetupItemView> = {}): SetupItemView => ({ id, title: id, about: "", optional: false, manual: { label: "", steps: [] }, you: "", state, ...extra });

test("counts and the sidebar: hidden when everything is done or skipped", () => {
  const items = [item("model", "done"), item("whatsapp", "skipped"), item("x", "na"), item("iphone", "todo"), item("mail", "declined")];
  assert.deepEqual(progress(items), { done: 1, total: 3, open: 1, skipped: 1, declined: 1 });
  assert.equal(progressLine(progress(items)), "1 of 3 done · 1 later · 1 not wanted");
  const c: SetupChecklist = { platform: "mac", items, open: 1, agentTask: null };
  assert.equal(showSetup(c), true);
  assert.equal(showSetup(c, items.map((i) => (i.state === "todo" ? { ...i, state: "skipped" } : i))), false);
  assert.equal(showSetup(null), false);
});

test("notifications granted in this browser count as done", () => {
  assert.equal(withBrowser([item("notify", "todo")], "granted")[0].state, "done");
  assert.equal(withBrowser([item("notify", "todo")], "default")[0].state, "todo");
});

test("state lines say who did it", () => {
  assert.equal(stateLine(item("a", "done", { by: "agent", detail: "3 repos" })), "Done by the setup agent · 3 repos");
  assert.equal(stateLine(item("a", "done", { by: "person" })), "Done by you");
  assert.equal(stateLine(item("a", "running", { detail: "Hardening server" })), "Running in background · Hardening server");
  assert.equal(stateLine(item("a", "todo", { optional: true })), "Optional");
  assert.equal(nextOpen([item("a", "todo"), item("b", "done"), item("c", "todo")], 0), 2);
});

test("running background items stay counted as open until done", () => {
  const items = [item("security", "running", { detail: "Hardening" }), item("model", "done")];
  assert.deepEqual(progress(items), { done: 1, total: 2, open: 1, skipped: 0, declined: 0 });
  assert.equal(showSetup({ platform: "server", items, open: 1, agentTask: null }), true);
  const g = railGroups(items);
  assert.deepEqual(g.open.map((i) => i.id), ["security"]);
  assert.deepEqual(g.finished.map((i) => i.id), ["model"]);
});

test("forDevice: every computer can pair; this device's steps come first", async () => {
  const { forDevice } = await import("./setupItems.ts");
  const mac = item("mac", "todo", { manual: { label: "", steps: ["On your Mac: install"] } });
  const desktop = item("desktop", "todo", { manual: { label: "", steps: ["Windows: run the installer", "Mac: install.sh", "Opens by itself"] } });
  const phone = item("iphone", "todo", { manual: { label: "", steps: ["iPhone: TestFlight", "Android: the APK", "Scan the code"] } });
  const win = forDevice([mac, desktop, phone], "windows");
  assert.equal(win[0].state, "todo", "a Windows PC pairs through the desktop app");
  assert.equal(win[1].manual.steps[0], "Windows: run the installer");
  assert.deepEqual(win[2].manual.steps, ["Android: the APK", "iPhone: TestFlight", "Scan the code"]);
  const onMac = forDevice([mac, desktop, phone], "mac");
  assert.equal(onMac[0].state, "todo");
  assert.deepEqual(onMac[1].manual.steps, ["Mac: install.sh", "Windows: run the installer", "Opens by itself"]);
  assert.deepEqual(onMac[2].manual.steps, phone.manual.steps);
  assert.equal(forDevice([item("mac", "done")], "linux")[0].state, "done", "a paired computer stays done");
  assert.equal(forDevice([mac], "ios")[0].state, "todo");
});

test("the sidebar's Set up item: hides when nothing is open, when hidden, or 14 days after the first start", () => {
  const now = 1_800_000_000_000;
  const day = 86_400_000;
  const base = { open: 3, apps: 1, closed: false, onboardedAt: now - day, now };
  assert.equal(setupBoxShown(base), true);
  assert.equal(setupBoxShown({ ...base, open: 0, apps: 0 }), false);
  assert.equal(setupBoxShown({ ...base, open: 0 }), true);
  assert.equal(setupBoxShown({ ...base, closed: true }), false);
  assert.equal(setupBoxShown({ ...base, onboardedAt: now - SETUP_BOX_DAYS * day }), false);
  assert.equal(setupBoxShown({ ...base, onboardedAt: null }), true);
  assert.equal(setupBoxShown({ ...base, closed: true, onboardedAt: now - 30 * day, forced: true }), true);
  assert.equal(setupBoxShown({ ...base, open: 0, apps: 0, forced: true }), false);
});

test("the rail: open items on top, everything finished below, each in the server's order", () => {
  const items = [item("model", "done"), item("github", "done"), item("security", "todo"), item("logins", "todo"), item("place", "done"), item("x", "na"), item("iphone", "skipped"), item("mail", "todo"), item("whatsapp", "declined")];
  const g = railGroups(items);
  assert.deepEqual(g.open.map((i) => i.id), ["security", "logins", "mail"]);
  assert.deepEqual(g.finished.map((i) => i.id), ["model", "github", "place", "iphone", "whatsapp"]);
  assert.deepEqual(railGroups([item("a", "todo")]), { open: [item("a", "todo")], finished: [] });
  assert.deepEqual(railGroups([item("a", "done")]).open, []);
});
