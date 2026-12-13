// GET /api/usage?days=7 or ?month=2026-11: where the Claude capacity went (usagelog.ts). Admins see everyone; others only their own tasks.
// "Actually paid" = the calls paid per use + the subscriptions of the Claude accounts in the days shown (fees.ts: the
// plan prices from Anthropic's pricing page, each account's plan from Anthropic where it says, else picked by hand);
// POST /api/usage/plan {account, plan} picks an account's plan (admins; the single person outside a shared server).
import type { Router } from './router.ts';
import { json, readBody, route } from './router.ts';
import { SOURCES, VENDORS, detectPlan, feeRows, googlePlanOf, loadPicks, planPrices, savePick, type FeeRow, type Sub } from '../fees.ts';
import { accountOf, codexPlan, listProviders } from '../providers.ts';
import { kitJson } from '../kit.ts';
import { googlePlan } from '../../kit/lib/plans.mjs';
import { planTokenOf } from '../accounts.ts';
import { DATA_DIR } from '../store.ts';
import { accountName, loadRegistry } from '../serveraccounts.ts';
import type { Ctx } from '../ctx.ts';
import { isAdmin } from '../authz.ts';
import { getPerson, isMultiplayer, listPeople } from '../people.ts';
import { readKeyFor } from '../providers.ts';
import { userName } from '../settings.ts';
import { categoryFor, classifyMissing, loadLedgerRows, summarize, titleOf, unsortedTasks } from '../usagelog.ts';

const KEY = 'OPENROUTER_API_KEY';

/** The classifier's OpenRouter key: the asker's own, else anyone's on this server (categories are shared). */
function classifierKey(person: string | null): string | null {
  if (!isMultiplayer()) return readKeyFor(KEY);
  const order = [person, ...listPeople().sort((a, b) => Number(b.admin) - Number(a.admin)).map((p) => p.id)].filter((x): x is string => !!x);
  for (const p of order) {
    const k = readKeyFor(KEY, p);
    if (k) return k;
  }
  return null;
}

/** The Claude accounts whose fees count for this person: on a shared server the registry's (admins: all, others: their
 *  own), elsewhere the one Claude login. */
function feeAccounts(ctx: Ctx, all: boolean): { id: string; label: string; owner?: string }[] {
  if (!isMultiplayer()) return [{ id: 'claude', label: 'Claude subscription' }];
  try {
    return loadRegistry()
      .accounts.filter((a) => all || (!!ctx.person && a.owner === ctx.person))
      .map((a) => ({ id: a.id, label: accountName(a), owner: a.owner }));
  } catch {
    // accounts.json does not read: no Claude subscriptions to count until it is fixed.
    return [];
  }
}

/** The ChatGPT and Google AI plans behind Codex and Antigravity: each person's own sign-in (admins: everyone's), only
 *  where the vendor says the plan. A person without such a sign-in has no row. */
async function engineSubs(ctx: Ctx, all: boolean): Promise<Sub[]> {
  const kinds = new Set(listProviders().map((p) => p.kind));
  if (!kinds.has('codex') && !kinds.has('antigravity')) return [];
  const people: (string | null)[] = !isMultiplayer() ? [null] : all ? listPeople().map((p) => p.id) : ctx.person ? [ctx.person] : [];
  const nameOf = (p: string | null) => (p ? (getPerson(p)?.name ?? p) : null);
  const jobs: Promise<Sub | null>[] = [];
  for (const p of people) {
    if (kinds.has('codex')) {
      jobs.push(
        codexPlan(p).then((plan) => (plan ? { id: `openai:${p ?? 'me'}`, vendor: 'openai', label: p ? `${nameOf(p)} · Codex` : 'Codex', ...(p ? { owner: p } : {}), plan } : null)),
      );
      // Every other Codex account (providers.ts accountOf) is a plan of its own.
      for (const c of listProviders().filter((x) => x.kind === 'codex' && accountOf(x)))
        jobs.push(
          codexPlan(p, accountOf(c)).then((plan) => (plan ? { id: `openai:${p ?? 'me'}:${c.id}`, vendor: 'openai', label: p ? `${nameOf(p)} · ${c.name}` : c.name, ...(p ? { owner: p } : {}), plan } : null)),
        );
    }
    if (kinds.has('antigravity'))
      jobs.push(
        googlePlanOf(p ?? '', async () => {
          if (!p) return googlePlan();
          const who = getPerson(p);
          return who ? ((await kitJson(who, ['plans'], { timeoutMs: 45_000 })) as { google?: { id: string; name: string } | null }).google ?? null : null;
        }).then((g) => (g ? { id: `google:${p ?? 'me'}`, vendor: 'google', label: p ? `${nameOf(p)} · Antigravity` : 'Antigravity', ...(p ? { owner: p } : {}), plan: g.id, planName: g.name } : null)),
      );
  }
  const done = Promise.all(jobs).then((r) => r.filter((x): x is Sub => !!x));
  return Promise.race([done, new Promise<Sub[]>((r) => setTimeout(() => r([]), 15_000))]);
}

export function register(router: Router) {
  router.add(async (ctx, req, res, url) => {
    const { parts, method } = route(req, url);
    if (parts[1] !== 'usage') return false;
    if (parts[2] === 'plan' && parts.length === 3 && method === 'POST') {
      if (isMultiplayer() && !isAdmin(ctx)) return json(res, 403, { error: 'Only an admin can set the plans of the accounts.' });
      const body = await readBody(req);
      const id = String(body.account ?? '');
      if (!feeAccounts(ctx, true).some((a) => a.id === id)) return json(res, 400, { error: `No account "${id}".` });
      const plan = body.plan === null || body.plan === '' ? null : String(body.plan ?? '');
      const known = planPrices('claude').plans;
      if (plan !== null && known && !known.some((p) => p.id === plan)) return json(res, 400, { error: `No plan "${plan}".` });
      savePick(DATA_DIR, id, plan, ctx.person ?? userName());
      return json(res, 200, { ok: true });
    }
    if (parts.length !== 2 || method !== 'GET') return false;
    // `month=YYYY-MM` (UTC, like the ledger's days): that whole calendar month, up to now for the current one.
    const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(url.searchParams.get('month') ?? '');
    const days = Math.min(60, Math.max(1, Number(url.searchParams.get('days')) || 7));
    const from = month ? Date.UTC(Number(month[1]), Number(month[2]) - 1, 1) : Date.now() - days * 86_400_000;
    const to = month ? Math.min(Date.now(), Date.UTC(Number(month[1]), Number(month[2]), 1) - 1) : Date.now();
    // The days the period covers (the subscriptions are spread over them): the month's days up to now, else `days`.
    const now = new Date();
    const span = !month ? days : Number(month[1]) === now.getUTCFullYear() && Number(month[2]) === now.getUTCMonth() + 1 ? now.getUTCDate() : new Date(Date.UTC(Number(month[1]), Number(month[2]), 0)).getUTCDate();
    const all = isAdmin(ctx);
    const ledger = loadLedgerRows(from, to).filter((r) => all || (!!ctx.person && r.p === ctx.person));
    const rows = ledger.filter((r) => 'm' in r);
    const antigravity = { turns: 0, tokens: 0 };
    for (const r of ledger) {
      if ('antigravityTokens' in r) {
        antigravity.turns++;
        antigravity.tokens += r.antigravityTokens;
      }
    }
    void classifyMissing(unsortedTasks(rows), classifierKey(ctx.person));
    const summary = summarize(rows, {
      from,
      to,
      names: (id) => getPerson(id)?.name ?? (id === 'unknown' ? (isMultiplayer() ? 'Unknown' : userName()) : id),
      title: titleOf,
      category: categoryFor,
    });
    const accounts = feeAccounts(ctx, all);
    const [detected, engines] = await Promise.all([
      Promise.all(accounts.map(async (a) => [a.id, await detectPlan(a.id, planTokenOf(a.id))] as const)).then(Object.fromEntries),
      engineSubs(ctx, all),
    ]);
    const prices = Object.fromEntries(VENDORS.map((v) => [v, planPrices(v)])) as Record<(typeof VENDORS)[number], ReturnType<typeof planPrices>>;
    const fees: FeeRow[] = feeRows([...accounts, ...engines], detected, loadPicks(DATA_DIR), Object.fromEntries(VENDORS.map((v) => [v, prices[v].plans])), span);
    const subs = fees.reduce((x, f) => x + f.inPeriod, 0);
    const perDay = subs / span;
    return json(res, 200, {
      ...summary,
      antigravity,
      days: span,
      total: { ...summary.total, perUse: summary.total.paid, subscriptions: subs, paid: summary.total.paid + subs },
      daily: summary.daily.map((d) => ({ ...d, paid: d.paid + perDay })),
      fees,
      feesEditable: !isMultiplayer() || all,
      plans: Object.fromEntries(VENDORS.map((v) => [v, { list: prices[v].plans ?? [], fetched: prices[v].fetched, error: prices[v].error, source: SOURCES[v], ...(prices[v].stale ? { stale: true } : {}) }])),
      scope: all ? 'all' : 'mine',
    });
  });
}
