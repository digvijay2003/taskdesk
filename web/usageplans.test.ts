// The plan-price wait (web/usageplans.ts): every case of web/usageplans.cases.json, the same cases the iPhone
// (UsageReportTests) and Android (UsageRulesTest) run.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { UsageVendor } from "./api.ts";
import { plansPending, plansWaiting } from "./usageplans.ts";

type Case = { name: string; summary: { plansPending?: boolean; plansLoading?: UsageVendor[] }; pending: boolean; waiting: UsageVendor[] };
const cases: Case[] = JSON.parse(readFileSync(new URL("./usageplans.cases.json", import.meta.url), "utf8")).cases;

test("every case of usageplans.cases.json", () => {
  assert.ok(cases.length >= 5);
  for (const c of cases) {
    assert.equal(plansPending(c.summary), c.pending, c.name);
    assert.deepEqual([...plansWaiting(c.summary, true)].sort(), c.waiting, c.name);
    assert.deepEqual([...plansWaiting(c.summary, false)], [], `${c.name} (List price)`);
  }
  assert.deepEqual([...plansWaiting(null, true)], []);
});
