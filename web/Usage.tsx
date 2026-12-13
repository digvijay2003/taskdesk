// Settings › Usage (⇧U): where the Claude capacity went, from the service's usage ledger (GET /api/usage).
// Shares per person (admins only), per kind (task turns, workflow runs, subagents, orchestrator, …), per category
// (coding, ops, …: a small model on OpenRouter sorts each task) and per model, the reasons the limits fill fast, and
// the tasks that cost most. Cost is the list price of the tokens (a price list the service fetches every 12 hours,
// server/prices.ts): for Claude accounts it measures how fast the limits fill, not money. "Actually paid" is the money:
// the calls paid per use (OpenRouter, an API key, a custom endpoint) plus the Claude accounts' monthly fees, spread over
// the days shown (server/fees.ts: prices from claude.com/pricing, plans from Anthropic or picked in Subscriptions).
import { keyAway } from "./surface.tsx";
import { useEffect, useState } from "react";
import { api, type Account, type UsagePlanList, type UsageShare, type UsageSummary, type UsageVendor } from "./api.ts";
import { SetAdvanced, SetGroup, SetTitle } from "./Settings.tsx";
import { Progress, Select, Segmented, Badge, Button, Card, IconButton, SkeletonRows } from "./ui.tsx";
import { UsageBars } from "./dialogs.tsx";
import { personColor, personName } from "./team.ts";
import { isTyping } from "./typing.ts";
import { getLang, langLocale, t, uiLocale, useT } from "./i18n.ts";

// English keeps its "en" number format; German uses de-DE.
const loc = () => (getLang() === "en" ? "en" : langLocale());

const money = (x: number) => (x >= 100 ? `$${Math.round(x).toLocaleString(loc())}` : `$${x.toFixed(x >= 10 ? 0 : 2)}`);
const pct = (x: number) => `${Math.round(x * 100)} %`;
const kTok = (x: number) => `${Math.round(x / 1000)}k`;
const ago = (at: number) => {
  const h = (Date.now() - at) / 3_600_000;
  return h < 1 ? t("less than an hour ago") : h < 48 ? t("{n} h ago", { n: Math.round(h) }) : t("{n} days ago", { n: Math.round(h / 24) });
};
const staleDate = (s: UsageSummary) => {
  const at = s.fees.map((f) => s.plans[f.vendor ?? "claude"]).filter((p) => p?.stale && p.fetched).map((p) => p.fetched!);
  return at.length ? Math.min(...at) : null;
};
const priceNote = (s: UsageSummary) => (s.prices.fetched ? t("Prices from OpenRouter's model list, updated {ago} (every 12 h).", { ago: ago(s.prices.fetched) }) : t("Built-in Claude prices: the price list was not fetched yet."));

function Bars({ rows, color, tip }: { rows: UsageShare[]; color?: (id: string) => string | undefined; tip?: (r: UsageShare) => string }) {
  const tr = useT();
  const max = Math.max(...rows.map((r) => r.cost), 0) || 1;
  return (
    <>
      {rows.map((r) => (
        <div key={r.id} className="mrow ubar-row" data-tip={tip ? tip(r) : tr("{n} calls · {cost}", { n: r.calls.toLocaleString(loc()), cost: money(r.cost) })}>
          <span className="ubar-label">{r.label}</span>
          <Progress className="ubar-line" value={(r.cost / max) * 100} color={color?.(r.id)} />
          <span className="ubar-val">
            {pct(r.share)} <span className="muted">· {money(r.cost)}</span>
          </span>
        </div>
      ))}
    </>
  );
}

/** The cost split the page shows (the parts add up to the total cost); the order is the one a reader expects. */
const COST_PARTS: { id: keyof UsageSummary["stats"]["parts"]; label: string }[] = [
  { id: "cacheRead", label: "Reading the prompt cache" }, // i18n-ignore: translated where shown
  { id: "cacheWrite", label: "Writing the prompt cache" }, // i18n-ignore: translated where shown
  { id: "output", label: "The answers" }, // i18n-ignore: translated where shown
  { id: "input", label: "New input" }, // i18n-ignore: translated where shown
];

/** `YYYY-MM` of a date (UTC, like the ledger's days) and the month `by` steps away from it. */
const monthOf = (d: Date) => d.toISOString().slice(0, 7);
const shiftMonth = (m: string, by: number) => monthOf(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1)));
const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString(loc(), { month: "long", year: "numeric", timeZone: "UTC" });

/** Every day of the month, the ones without use as empty columns, so months line up and compare by eye. */
function fillMonth(s: UsageSummary, month: string): UsageSummary["daily"] {
  const n = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const last = month === monthOf(new Date()) ? new Date().getUTCDate() : n;
  return Array.from({ length: last }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, "0")}`;
    return s.daily.find((d) => d.day === day) ?? { day, cost: 0, paid: 0, byPerson: {} };
  });
}

function Daily({ s, rows = s.daily, dense }: { s: UsageSummary; rows?: UsageSummary["daily"]; dense?: boolean }) {
  const tr = useT();
  const max = Math.max(...rows.map((d) => d.cost), 0) || 1;
  const total = rows.reduce((n, d) => n + d.cost, 0);
  const people = [...new Set(s.daily.flatMap((d) => Object.keys(d.byPerson)))];
  const changeDay = s.change ? new Date(s.change.at).toISOString().slice(0, 10) : null;
  return (
    <div className={`udaily ${dense ? "dense" : ""}`}>
      {rows.map((d) => (
        <div key={d.day} className={`udaily-col ${d.day === changeDay ? "change" : ""}`}>
          <span className="udaily-stack" style={{ height: `${(d.cost / max) * 100}%` }} data-tip={people.length > 1 ? undefined : d.paid ? tr("{day}: {cost} list price, {paid} paid · {share} of the days shown", { day: d.day, cost: money(d.cost), paid: money(d.paid), share: pct(total ? d.cost / total : 0) }) : tr("{day}: {cost} list price · {share} of the days shown", { day: d.day, cost: money(d.cost), share: pct(total ? d.cost / total : 0) })}>
            {people.map((p) => {
              const c = d.byPerson[p] ?? 0;
              return (
                <span
                  key={p}
                  style={{ flex: c, background: people.length > 1 ? personColor(p) : undefined }}
                  data-tip={people.length > 1 ? (d.paid ? tr("{day} · {person}: {cost} · {share} of the day ({total} list price, {paid} paid)", { day: d.day, person: s.people.find((x) => x.id === p)?.label ?? p, cost: money(c), share: pct(d.cost ? c / d.cost : 0), total: money(d.cost), paid: money(d.paid) }) : tr("{day} · {person}: {cost} · {share} of the day ({total} list price)", { day: d.day, person: s.people.find((x) => x.id === p)?.label ?? p, cost: money(c), share: pct(d.cost ? c / d.cost : 0), total: money(d.cost) })) : undefined}
                />
              );
            })}
          </span>
          <span className="udaily-day">{dense && Number(d.day.slice(8)) % 5 !== 1 ? "" : d.day.slice(8)}</span>
        </div>
      ))}
    </div>
  );
}

/** The Claude accounts with their plan and its list price: what the subscriptions add to "actually paid" in the days
 *  shown. A plan comes from Anthropic where it says (`api`), else someone picks it here (`manual`, flagged as maybe out
 *  of date). The prices come from claude.com/pricing (server/fees.ts). */
const VENDOR_NAME: Record<UsageVendor, string> = { claude: "Anthropic", openai: "OpenAI", google: "Google" };

/** When each Claude account's limits reset, always, not only at the limit. Claude has no daily limit: a 5-hour window
 *  (starts with the first message) and a weekly one. A window nobody started has no reset time yet. */
function Limits() {
  const tr = useT();
  const [accounts, setAccounts] = useState<Account[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => api.accounts().then((a) => live && setAccounts(a.filter((x) => x.usage && !x.expired))).catch(() => {});
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (!accounts.length) return null;
  return (
    <SetGroup
      title={tr("Limits")}
      tip={tr("Claude has no daily limit: a 5-hour window that starts with your first message, and a weekly one. Until the time shown you can use all of it; then it starts again.")}
    >
      {accounts.map((a) => (
        <div key={a.email} className="mrow ulimit-row">
          <span className="ulimit-label">{a.email}</span>
          {a.usage && <UsageBars usage={a.usage} />}
        </div>
      ))}
    </SetGroup>
  );
}

function Subscriptions({ s, onChange }: { s: UsageSummary; onChange: () => void }) {
  const tr = useT();
  const total = s.fees.reduce((x, f) => x + (f.monthly ?? 0), 0);
  const used = [...new Set(s.fees.map((f) => f.vendor ?? "claude"))];
  const broken = used.filter((v) => s.plans[v]?.error);
  const stale = used.filter((v) => s.plans[v]?.stale && s.plans[v].fetched);
  const unknown = s.fees.some((f) => (f.vendor ?? "claude") === "claude" && !f.plan && !s.plans.claude?.error);
  const notes = [
    ...broken.map((v) => tr("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", { source: s.plans[v].source, error: s.plans[v].error ?? "", vendor: VENDOR_NAME[v] })),
    ...stale.map((v) => tr("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", { date: new Date(s.plans[v].fetched!).toLocaleDateString(uiLocale()), source: s.plans[v].source, vendor: VENDOR_NAME[v] })),
    unknown
      ? s.feesEditable
        ? tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.")
        : tr("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here.")
      : "",
    !broken.length && !unknown ? tr("{cost} a month in total.", { cost: money(total) }) : "",
  ].filter(Boolean);
  const read = used.map((v) => (s.plans[v]?.fetched ? tr("{source} (read {ago})", { source: s.plans[v]?.source ?? "", ago: ago(s.plans[v].fetched!) }) : `${s.plans[v]?.source}`)).join(", ");
  return (
    <SetGroup
      title={tr("Subscriptions")}
      tip={tr("Each subscription's plan at its list price (US prices from {read}), spread over the {n} days shown. Codex and Antigravity rows come from each person's own sign-in. Discounts, vouchers and credits are not included.", { read, n: s.days })}
      note={`${notes.join(" ")} ${tr("List prices: discounts and vouchers are not included.")}`}
    >
      {s.fees.map((f) => {
        const vendor = f.vendor ?? "claude";
        const plans = s.plans[vendor];
        return (
          <div key={f.id} className="mrow ubar-row">
            <span className="ubar-label">{f.label}</span>
            {f.source === "manual" && (
              <span className="uplan-warn" data-tip={f.setBy ? tr("Set by hand by {person} on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", { person: personName(f.setBy), date: new Date(f.setAt ?? 0).toLocaleDateString(uiLocale()) }) : tr("Set by hand on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", { date: new Date(f.setAt ?? 0).toLocaleDateString(uiLocale()) })}>
                {tr("set by hand · may have changed")}
              </span>
            )}
            <span className="mrow-fill" />
            {f.source === "api" ? (
              <span className="ubar-val" data-tip={f.monthly === null && !plans?.error ? tr("{vendor} says it is on this plan. Its price is not on {source}.", { vendor: VENDOR_NAME[vendor], source: plans?.source ?? "" }) : tr("{vendor} says it is on this plan.", { vendor: VENDOR_NAME[vendor] })}>
                {f.planName ?? f.plan}
              </span>
            ) : vendor === "claude" && s.feesEditable && !plans?.error ? (
              <PlanPick id={f.id} plan={f.plan} plans={plans?.list ?? []} onSaved={onChange} />
            ) : (
              <span className="ubar-val">{f.planName ?? (f.plan || tr("unknown"))}</span>
            )}
            <span className="ubar-val" data-tip={f.monthly === null ? "" : tr("{cost} a month; its part of the {n} days", { cost: money(f.monthly), n: s.days })}>
              {f.monthly === null ? "–" : money(f.inPeriod)}
            </span>
          </div>
        );
      })}
    </SetGroup>
  );
}

function PlanPick({ id, plan, plans, onSaved }: { id: string; plan: string | null; plans: UsagePlanList["list"]; onSaved: () => void }) {
  const tr = useT();
  const [err, setErr] = useState("");
  return (
    <Select
      className="uplan-select"
      value={plan ?? ""}
      ariaLabel={tr("Plan")}
      invalid={!!err}
      tip={err || tr("The plan this account is on")}
      onChange={(v) =>
        api
          .usagePlan(id, v || null)
          .then(() => (setErr(""), onSaved()))
          .catch((x: Error) => setErr(x.message))
      }
      options={[{ value: "", label: tr("Unknown") }, ...plans.map((p) => ({ value: p.id, label: tr("{name} · {cost} a month", { name: p.name, cost: money(p.monthly) }), short: p.name }))]}
    />
  );
}

const DAYS = [7, 14, 30];

export function UsagePage({ onOpenTask }: { onOpenTask?: (id: string) => void }) {
  const tr = useT();
  const [days, setDays] = useState(7);
  // A calendar month (YYYY-MM) instead of the last N days; null = the last N days.
  const [month, setMonth] = useState<string | null>(null);
  const thisMonth = monthOf(new Date());
  const [s, setS] = useState<UsageSummary | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const costParts: UsageShare[] = s
    ? COST_PARTS.map((p) => {
        const cost = s.stats.parts[p.id];
        return { id: p.id, label: tr(p.label), cost, share: s.total.cost ? cost / s.total.cost : 0, calls: 0 };
      })
    : [];
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api
        .usage(month ?? days)
        .then((r) => {
          if (!live) return;
          setS(r);
          setError("");
          // The classifier sorts new tasks in the background: look again shortly.
          if (r.classifying) timer = setTimeout(load, 5000);
        })
        .catch((e: Error) => live && setError(e.message));
    void load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [days, month, reload]);
  // Keys on this page: D steps through 7 / 14 / 30 days, M the month view, ← / → the month before / after, T this month.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (k === "d") {
        // From the month view D goes back to the last N days; there it steps to the next span.
        if (!month) setDays((d) => DAYS[(DAYS.indexOf(d) + 1) % DAYS.length]);
        setMonth(null);
      }
      else if (k === "m") setMonth((m) => m ?? thisMonth);
      else if (k === "t" && month) setMonth(thisMonth);
      else if (e.key === "ArrowLeft" && month) setMonth(shiftMonth(month, -1));
      else if (e.key === "ArrowRight" && month && month < thisMonth) setMonth(shiftMonth(month, 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [month, thisMonth]);
  return (
    <>
      <SetTitle title={tr("Usage")}>
        <Segmented
          as="span"
          label={tr("Period")}
          value={month ? "month" : String(days)}
          onChange={(v) => (v === "month" ? setMonth(month ?? thisMonth) : (setMonth(null), setDays(Number(v) as typeof days)))}
          options={[...DAYS.map((d) => ({ value: String(d), label: tr("{n} days", { n: d }), tip: tr("The last {n} days · D", { n: d }) })), { value: "month", label: tr("Month"), tip: tr("One calendar month · M") }]}
        />
      </SetTitle>
      {month && (
        <div className="umonth">
          <IconButton label={tr("Previous month")} tip={tr("Previous month · ←")} onClick={() => setMonth(shiftMonth(month, -1))}>
            ‹
          </IconButton>
          <b>{monthName(month)}</b>
          <IconButton label={tr("Next month")} tip={tr("Next month · →")} disabled={month >= thisMonth} onClick={() => setMonth(shiftMonth(month, 1))}>
            ›
          </IconButton>
          {month !== thisMonth && (
            <Button variant="ghost" size="sm" onClick={() => setMonth(thisMonth)} tip={tr("Back to this month · T")}>
              {tr("This month")}
            </Button>
          )}
        </div>
      )}
      {error && <p className="muted">{error}</p>}
      {!s && !error && <SkeletonRows rows={4} label={tr("Loading…")} />}
      {s && (
        <>
          <div className="usum">
            <Card size="sm" data-tip={`${tr("What all these tokens cost at list price. For Claude accounts it shows how fast the limits fill, not money.")} ${priceNote(s)}`}>
              <b>{money(s.total.cost)}</b>
              <span className="muted">{s.scope === "all" ? tr("list price · everyone") : tr("list price · your tasks")}</span>
            </Card>
            <Card size="sm" data-tip={`${tr("Money really spent in these {n} days: the subscriptions (Claude accounts, and the ChatGPT and Google AI plans behind Codex and Antigravity: each plan's list price, spread over the days; discounts not included) {subs} + calls paid per use (OpenRouter, an API key, a custom endpoint) {perUse}. Local models are free.", { n: s.days, subs: money(s.total.subscriptions), perUse: money(s.total.perUse) })} ${priceNote(s)}`}>
              <b>{money(s.total.paid)}</b>
              <span className="muted">{tr("actually paid")}{s.fees.some((f) => s.plans[f.vendor ?? "claude"]?.error) ? ` · ${tr("plan prices unavailable")}` : staleDate(s) ? ` · ${tr("plan prices from {date}", { date: new Date(staleDate(s)!).toLocaleDateString(uiLocale()) })}` : s.fees.some((f) => !f.plan) ? ` · ${tr("some plans not set")}` : ""}</span>
            </Card>
            {month && (
              <Card size="sm">
                <b>{money(s.total.cost / Math.max(1, fillMonth(s, month).length))}</b>
                <span className="muted">{tr("a day on average")}</span>
              </Card>
            )}
            <Card size="sm">
              <b>{s.total.calls.toLocaleString(loc())}</b>
              <span className="muted">{tr("model calls")}</span>
            </Card>
            {!!s.antigravity?.turns && (
              <Card size="sm" data-tip={tr("Antigravity reports token totals per turn. Its model-call count and cost are unavailable.")}>
                <b>{s.antigravity.tokens.toLocaleString(loc())}</b>
                <span className="muted">{tr("Antigravity tokens")}</span>
              </Card>
            )}
            {s.change && s.change.afterHours >= 6 && (
              <Card size="sm" data-tip={tr("Compaction at 400k, cache-stable workflow runs and the Opus/Sonnet router went live on 3 Dec.")}>
                <b>
                  {money(s.change.beforePerDay)} → {money(s.change.afterPerDay)}
                </b>
                <span className="muted">{tr("a day: before → since 3 Dec")}</span>
              </Card>
            )}
          </div>
          <Limits />
          <SetGroup title={month ? monthName(month) : tr("Per day")}>
            {month ? <Daily s={s} rows={fillMonth(s, month)} dense /> : <Daily s={s} />}
          </SetGroup>
          {s.scope === "all" && s.people.length > 1 && (
            <SetGroup title={tr("Per person")}>
              <Bars rows={s.people} color={(id) => personColor(id)} />
            </SetGroup>
          )}
          {s.fees.length > 0 && <Subscriptions s={s} onChange={() => setReload((n) => n + 1)} />}
          {s.paid.length > 0 && (
            <SetGroup title={tr("Paid per use")} tip={`${tr("What the calls paid per use cost, per model.")} ${priceNote(s)}`}>
              <Bars rows={s.paid} />
            </SetGroup>
          )}
          <SetGroup title={tr("Top tasks")}>
            {s.top.map((t) => (
              <div key={t.id} className={`mrow utop ${onOpenTask && !t.id.includes(":") ? "link" : ""}`} onClick={() => onOpenTask && !t.id.includes(":") && onOpenTask(t.id)}>
                <div className="mrow-main">
                  {s.scope === "all" && t.person && <span className="udot" style={{ background: personColor(t.person) }} data-tip={s.people.find((p) => p.id === t.person)?.label} />}
                  <span className="mrow-name">{t.title}</span>
                  <span className="mrow-fill" />
                  <Badge>{s.categories.find((c) => c.id === t.category)?.label ?? t.category}</Badge>
                  <b className="utop-cost">{money(t.cost)}</b>
                </div>
                <div className="utop-why muted">
                  {t.why} · {tr("{n} calls · {ctx} avg · {hits} cache hits", { n: t.calls.toLocaleString(loc()), ctx: kTok(t.avgContext), hits: pct(t.cacheHit) })}
                </div>
              </div>
            ))}
          </SetGroup>
          <SetAdvanced title={tr("Details")} groups>
          <SetGroup title={tr("Per kind")} tip={tr("Task turns: your tasks' own sessions. Workflow runs: scheduled runs. Orchestrator and router calls are recorded from 3 Dec on.")}>
            <Bars rows={s.kinds} />
          </SetGroup>
          <SetGroup title={tr("Per category")} foot={s.classifying ? tr("Sorting new tasks…") : undefined} tip={tr("A small model on OpenRouter sorts each task once.")}>
            <Bars rows={s.categories} />
          </SetGroup>
          <SetGroup title={tr("Why the limits fill fast")}>
            <div className="mrow ubar-row">
              <span className="ubar-label">{tr("Opus and Fable")}</span>
              <span className="ubar-val">{tr("{share} of cost", { share: pct(s.stats.opusShare) })}</span>
            </div>
            <div className="mrow ubar-row" data-tip={tr("Every call sends the whole context again; above 400k a call costs 2–3× a 100k call.")}>
              <span className="ubar-label">{tr("Calls above 400k context")}</span>
              <span className="ubar-val">
                {tr("{calls} of calls · {cost} of cost", { calls: pct(s.stats.over400kCalls), cost: pct(s.stats.over400k) })}
              </span>
            </div>
            <div className="mrow ubar-row">
              <span className="ubar-label">{tr("Average context per call")}</span>
              <span className="ubar-val">{kTok(s.stats.avgContext)}</span>
            </div>
            <div className="mrow ubar-row" data-tip={tr("Share of input tokens read from the prompt cache (cheap). The rest is written to the cache or sent new.")}>
              <span className="ubar-label">{tr("Cache hits")}</span>
              <span className="ubar-val">{pct(s.stats.cacheHit)}</span>
            </div>
            <Bars rows={s.stats.contexts.filter((c) => c.calls).map((c) => ({ id: c.label, label: tr("{label} · {cost}/call", { label: c.label, cost: money(c.perCall) }), cost: c.cost, share: s.total.cost ? c.cost / s.total.cost : 0, calls: c.calls }))} />
          </SetGroup>
          <SetGroup title={tr("What the cost pays for")} tip={tr("The list price split by what a call paid for. A long session pays mostly for reading and writing its prompt cache, not for the answers.")}>
            <Bars rows={costParts} tip={(r) => tr("{part} of {total}", { part: money(r.cost), total: money(s.total.cost) })} />
            <div className="mrow ubar-row" data-tip={tr("Scheduled runs and long agents between 00:00 and 07:00: they fill the limits while nobody watches.")}>
              <span className="ubar-label">{tr("Night work (00:00–07:00)")}</span>
              <span className="ubar-val">{pct(s.stats.night)}</span>
            </div>
          </SetGroup>
          </SetAdvanced>
        </>
      )}
    </>
  );
}
