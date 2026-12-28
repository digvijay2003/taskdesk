// The app's deep links under both names (deeplink.ts): the cases shared with the desktop app and the phone apps.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { LINK_SCHEME, SCHEMES, canonicalLink } from "./deeplink.ts";
import { pastedJoin } from "./joinpaste.ts";
import { localBrowserKind, localBrowserName } from "./localbrowser.ts";
import { safeHref } from "./links.ts";

const { cases } = JSON.parse(fs.readFileSync(new URL("./deeplink.cases.json", import.meta.url), "utf8")) as { cases: { name: string; url: string; want: string }[] };

test("canonicalLink: the shared cases", () => {
  for (const c of cases) assert.equal(canonicalLink(c.url), c.want, c.name);
});

test("both names open, links Dreamshift makes stay taskdesk:// for now", () => {
  assert.deepEqual([...SCHEMES], ["taskdesk", "dreamshift"]);
  assert.equal(LINK_SCHEME, "taskdesk");
});

test("a pasted invite link, an opened share link and a link chip under the new name", () => {
  assert.equal(pastedJoin("Here: dreamshift://join?control=https%3A%2F%2Fmesh.example.com&key=key-0123456789.", "server"), "taskdesk://join?control=https%3A%2F%2Fmesh.example.com&key=key-0123456789"); // gitleaks:allow (made-up test values)
  assert.equal(localBrowserKind("dreamshift://netshare/0123456789abcdef/"), "share");
  assert.equal(localBrowserName({ url: "dreamshift://netshare/0123456789abcdef/app", label: "" }), "Shared page /app");
  assert.equal(safeHref("dreamshift://netshare/0123456789abcdef"), "dreamshift://netshare/0123456789abcdef");
});
