// What is inside a Settings page (web/settings.actions.json, `.claude/rules/settings-parity.md`): every action, child
// page and list operation that is not the same on web, iPhone and Android is written down there, with the apps that
// have it and why the others do not. This test reads the code of all three apps: each entry's `find` must match on
// exactly the apps in its `on`, so building a missing piece (or dropping one) fails here until the file follows.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import data from "./settings.actions.json" with { type: "json" };
import { SETTINGS_SPEC, type Platform } from "./settingstree.ts";

type Action = { id: string; page: string; what: string; find?: string; unchecked?: string; on: Platform[]; why?: string; approved?: boolean };
const ACTIONS = (data as { actions: Action[] }).actions;
const ALL: Platform[] = ["web", "ios", "android"];
const root = fileURLToPath(new URL("..", import.meta.url));

/** The app's own code: no tests, no translation tables (they hold every English key of every app). */
function code(dir: string, ext: RegExp, skip: RegExp): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) {
        if (!skip.test(p)) walk(p);
      } else if (ext.test(f) && !skip.test(p)) out.push(readFileSync(p, "utf8"));
    }
  };
  walk(join(root, dir));
  return out.join("\n");
}

const SRC: Record<Platform, string> = {
  web: code("web", /\.tsx?$/, /\.test\.ts$|\/i18n(\/|$)|node_modules|\/dist(\/|$)/),
  ios: code("ios/Dreamshift", /\.swift$/, /Localizable|\.lproj|\/L10n|Strings\w*\.swift$/),
  android: code("android/app/src/main/java", /\.kt$/, /\/i18n\/|Strings\w*\.kt$/),
};

test("every entry names its page, the apps that have it, and a reason for the others", () => {
  const ids = new Set<string>();
  for (const a of ACTIONS) {
    assert.ok(!ids.has(a.id), `${a.id} twice`);
    ids.add(a.id);
    assert.ok(a.page in SETTINGS_SPEC.pages, `${a.id}: no page ${a.page} in web/settings.cases.json`);
    assert.ok(a.on.length && a.on.every((p) => ALL.includes(p)), `${a.id}: on`);
    assert.ok(a.find || a.unchecked, `${a.id}: a find, or why it cannot be found in code (unchecked)`);
    // Only what differs belongs here: an entry on all three apps is done and goes.
    assert.ok(a.on.length < ALL.length, `${a.id} is on every app now: remove it from settings.actions.json`);
    assert.ok(a.why, `${a.id}: why it is not on every app`);
    // An exception (any reason but "later") is Janik's call: it says whether he approved it.
    if (a.why !== "later") assert.equal(typeof a.approved, "boolean", `${a.id}: an exception says approved: true or false`);
  }
});

test("each entry is in the code of exactly the apps it names", () => {
  const wrong: string[] = [];
  for (const a of ACTIONS) {
    if (!a.find) continue;
    const re = new RegExp(a.find);
    for (const p of ALL) {
      const has = re.test(SRC[p]);
      if (has !== a.on.includes(p)) wrong.push(`${a.id}: ${has ? "found" : "not found"} on ${p}, but on is [${a.on.join(", ")}]`);
    }
  }
  assert.deepEqual(wrong, []);
});
