import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNote, matches, partOf, sortSecrets } from "./secretlist.ts";

const row = (name: string, more: Record<string, unknown> = {}) => ({ name, title: name, service: "taskdesk", usedBy: [] as { kind: "connector"; label: string; to: string }[], ...more });

test("what needs you: a missing key, a failed check, a key Dreamshift cannot open at its level", () => {
  assert.equal(partOf(row("A", { missing: true })), "needs");
  assert.equal(partOf(row("B", { check: { ok: false, at: 1 } })), "needs");
  assert.equal(partOf(row("C", { conflict: { at: 1, from: "kit" } })), "needs");
  assert.equal(partOf(row("C", { serverCannot: true })), "needs");
  assert.equal(partOf(row("D", { check: { ok: null, at: 1 } })), "agents");
  assert.equal(partOf(row("E", { usedBy: [{ kind: "connector", label: "linear connector", to: "connectors" }] })), "used");
});

test("the list: needs you first, then in use, then agents and scripts; the kit's own keys before other services, A–Z", () => {
  const used = { usedBy: [{ kind: "connector", label: "x", to: "connectors" }] };
  const out = sortSecrets([row("Z_KEY"), row("B_USED", used), row("deploy", { service: "acme" }), row("A_KEY"), row("Y_MISSING", { missing: true }), row("A_USED", used)]);
  assert.deepEqual(out.map((r) => r.name), ["Y_MISSING", "A_USED", "B_USED", "A_KEY", "Z_KEY", "deploy"]);
});

test("the check toast uses the server detail for an inconclusive check instead of saying no check is known", () => {
  const tr = (key: string, vars?: Record<string, string | number>) => key.replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? ""));
  assert.equal(checkNote({ ok: true }, "GROQ", tr), "GROQ works.");
  assert.equal(checkNote({ ok: false, detail: "Groq refused it (401)" }, "GROQ", tr), "GROQ failed: Groq refused it (401)");
  assert.equal(checkNote({ ok: null, detail: "Groq could not check it now (429: rate limited); try again later" }, "GROQ", tr), "Groq could not check it now (429: rate limited); try again later");
  assert.equal(checkNote({ ok: null, detail: "Groq not reachable (timeout)" }, "GROQ", tr), "Groq not reachable (timeout)");
  assert.equal(checkNote({ ok: null }, "GROQ", tr), "No check is known for GROQ.");
});

test("the filter: name, title, service and what uses it", () => {
  const r = row("STRIPE_KEY", { title: "Stripe restricted key", usedBy: [{ kind: "connector", label: "stripe connector", to: "connectors" }] });
  assert.ok(matches(r, ""));
  assert.ok(matches(r, "stripe_k"));
  assert.ok(matches(r, "restricted"));
  assert.ok(matches(r, "CONNECTOR"));
  assert.ok(!matches(r, "linear"));
  // A Turkish İ in the title: typing i finds it (#2543), same as the sidebar (fold).
  assert.ok(matches(row("IYZICO", { title: "İyzico API key" }), "iyzico"));
});
