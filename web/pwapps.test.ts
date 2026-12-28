// The phone apps offer the same password managers for Import as the web (pwapps.data.ts): the same names, steps,
// formats, files and logos, in the same order (ios/Dreamshift/PwApps.swift, android/…/ui/PwApps.kt).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PW_APPS } from "./pwapps.data.ts";

const root = new URL("..", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
const swift = read("ios/Dreamshift/PwApps.swift");
const kotlin = read("android/app/src/main/java/dev/taskdesk/mobile/ui/PwApps.kt");
const q = (s: string) => JSON.stringify(s);

test("every app of the web's Import is on the iPhone and Android, with the same steps, formats and logo", () => {
  for (const [name, src] of [["iOS", swift], ["Android", kotlin]] as const) {
    let at = -1;
    for (const a of PW_APPS) {
      const i = src.indexOf(q(a.id));
      assert.ok(i > at, `${name}: ${a.id} missing or out of order`);
      at = i;
      const line = src.slice(i, src.indexOf("\n", i));
      for (const s of [a.name, a.accept, ...a.steps, ...a.formats]) assert.ok(line.includes(name === "Android" ? q(s).replaceAll("$", "\\$") : q(s)), `${name}: ${a.id} lacks ${s}`);
      if (a.mono) assert.ok(line.includes(q(a.mono)), `${name}: ${a.id} letter`);
      if (a.glyph) {
        if (name === "Android") assert.ok(line.includes(q(a.glyph)), `Android: ${a.id} logo`);
        else assert.ok(read(`ios/Dreamshift/Assets.xcassets/pw-${a.id}.imageset/pw-${a.id}.svg`).includes(`d="${a.glyph}"`), `iOS: ${a.id} logo`);
      }
    }
    assert.equal((src.match(/PwApp\(/g) ?? []).length - (name === "iOS" ? 0 : 1), PW_APPS.length, `${name}: an app the web does not have`);
  }
});
