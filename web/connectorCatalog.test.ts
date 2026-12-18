import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { CATALOG, byAgent, connectedAs, connectPrompt, entryOf, logoOf, newName } from "./connectorCatalog.ts";

const e = (id: string) => CATALOG.find((x) => x.id === id)!;

test("connected: same name, name-account, or the last part of the id", () => {
  assert.equal(connectedAs(e("google"), ["google-work"]), "google-work");
  assert.equal(connectedAs(e("github"), ["github"]), "github");
  assert.equal(connectedAs(e("notion"), ["notion"]), "notion");
  assert.equal(connectedAs(e("linear"), ["linearb"]), null);
  assert.equal(connectedAs(e("slack"), []), null);
});

test("the new connector's name, and a prompt without secrets", () => {
  assert.equal(newName(["a"], ["a", "b"]), "b");
  assert.equal(newName(["a"], ["a"]), null);
  const p = connectPrompt(e("hubspot"));
  assert.match(p, /taskdesk add hubspot/);
  assert.match(p, /secret: true/);
});

test("every entry has a unique id and an add input", () => {
  assert.equal(new Set(CATALOG.map((x) => x.id)).size, CATALOG.length);
  for (const x of CATALOG) assert.ok(x.add && x.title && x.about);
});

test("every service has its logo file", () => {
  for (const e of CATALOG) assert.ok(existsSync(new URL(`./public${logoOf(e)}`, import.meta.url)), `${e.id}: web/public${logoOf(e)}`);
});

test("Cloudflare is its API server with a sign-in, not the docs server", () => {
  assert.equal(e("cloudflare").add, "https://mcp.cloudflare.com/mcp");
  assert.equal(e("cloudflare").how, "login");
});

test("keys, own OAuth apps and accounts go to a task; sign-ins stay on the page", () => {
  assert.equal(byAgent(e("hubspot")), true);
  assert.equal(byAgent(e("zoom")), true);
  assert.equal(byAgent(e("google")), true);
  assert.equal(byAgent(e("cloudflare")), false);
  assert.equal(byAgent(e("context7")), false);
  const p = connectPrompt(e("asana"), { shared: true, failed: "x" });
  assert.match(p, /--client-id/);
  assert.match(p, /GET \/api\/logins\/redirect\?name=asana/);
  assert.match(p, /POST \/api\/logins\/login/);
  const own = connectPrompt(e("asana"));
  assert.match(own, /localhost:53682\/callback/);
  assert.match(own, /taskdesk gateway login asana --start/);
  assert.doesNotMatch(own, /\/api\/logins/);
  assert.match(p, /ASANA_OAUTH_CLIENT_SECRET --stdin/);
  assert.match(p, /failed: x/);
  assert.match(connectPrompt(e("slack")), /--stdin/);
});

test("no service whose sign-in refuses every app Dreamshift can register (#1320)", () => {
  // Checked against each service's OAuth metadata and a registration (see .claude/rules/connector-catalog.md):
  // Dropbox registers only pre-registered partners (localhost aside), Figma refuses every registration.
  for (const x of CATALOG) assert.doesNotMatch(x.add, /mcp\.dropbox\.com|com\.figma\.mcp|mcp\.figma\.com/, x.id);
  for (const x of CATALOG) assert.ok(["login", "key", "app", "account", "none"].includes(x.how), x.id);
});

test("a failed sign-in on a shared server falls back to the kit's localhost sign-in", () => {
  const p = connectPrompt(e("vercel"), { shared: true, failed: "vercel: client registration failed (400: not approved)" });
  assert.match(p, /POST \/api\/logins\/login/);
  assert.match(p, /taskdesk gateway login vercel --start/);
  assert.match(p, /in the server browser and sign in/);
  assert.doesNotMatch(connectPrompt(e("vercel")), /return address/);
});

test("a connected connector finds its catalog entry by name", () => {
  assert.equal(entryOf("google-alice")?.id, "google");
  assert.equal(entryOf("microsoft-alice")?.id, "ms365");
  assert.equal(entryOf("hubspot-acme")?.id, "hubspot");
  assert.equal(entryOf("my-own-thing"), null);
});

test("Google: account first, then a client already here, Claude's own connectors on a computer, a project only after a yes", () => {
  const g = e("google");
  const at = (p: string, s: string) => {
    const i = p.indexOf(s);
    assert.ok(i >= 0, `missing: ${s}`);
    return i;
  };
  const computer = connectPrompt(g);
  const order = ["which Google account", "GOOGLE_OAUTH_CLIENT_ID", "claude.ai › Settings › Connectors", "why a Google Cloud project is needed"].map((s) => at(computer, s));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.match(computer, /only Claude sessions, not Codex, Antigravity/);
  assert.match(computer, /Never start a project on your own\. Only on my yes/);
  // A shared server: its Claude accounts are shared setup tokens, so no claude.ai connectors; still a project only on a yes.
  const server = connectPrompt(g, { shared: true });
  assert.doesNotMatch(server, /claude\.ai › Settings › Connectors/);
  assert.ok(at(server, "which Google account") < at(server, "GOOGLE_OAUTH_CLIENT_ID"));
  assert.ok(at(server, "GOOGLE_OAUTH_CLIENT_ID") < at(server, "why a Google Cloud project is needed"));
  assert.match(server, /Never start a project on your own/);
  assert.match(server, /server browser/);
  // No phone-held protected accounts any more, and Microsoft 365 needs no Google project.
  assert.doesNotMatch(server, /Protected/);
  assert.doesNotMatch(connectPrompt(e("ms365")), /Google Cloud/);
});
