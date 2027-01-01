// Whether the AI cost page still waits for plan prices, one rule for the web (Usage.tsx), the iPhone (UsageReport.swift)
// and Android (UsageRules.kt); the cases are web/usageplans.cases.json, which all three tests read.
import type { UsageSummary, UsageVendor } from "./api.ts";

type Plans = Pick<UsageSummary, "plansLoading" | "plansPending">;
const VENDORS: UsageVendor[] = ["claude", "openai", "google"];

/** Plans are still being read: some vendor is in plansLoading. */
export const plansPending = (s: Plans) =>
  // COMPAT-UNTIL 2027-07-12: servers before plansLoading flag only the whole lookup (plansPending)
  !!s.plansLoading?.length || (!s.plansLoading && !!s.plansPending);

/** The vendors whose plans are still being read, in Actual cost (List price needs no plans): their subscriptions are
 *  missing, so their rows, the totals and everything split by what was paid show as loading until they are in. */
export const plansWaiting = (s: Plans | null | undefined, actual: boolean): Set<UsageVendor> =>
  // COMPAT-UNTIL 2027-07-12: servers before plansLoading flag only the whole lookup: every vendor waits (no rows guessed)
  new Set(actual && s ? s.plansLoading ?? (s.plansPending ? VENDORS : []) : []);
