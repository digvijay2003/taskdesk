// Settings › AI cost. Both cost measures come from the server ledger and share one set of report controls.
import { keyAway } from "./surface.tsx";
import { useEffect, useState, type ReactNode } from "react";
import { api, type UsageBreakdown, type UsagePlanList, type UsageProvider, type UsageSummary, type UsageVendor } from "./api.ts";
import { SetGroup, SetTitle } from "./Settings.tsx";
import { Progress, Select, Segmented, Badge, Button, IconButton, InfoTip, SkeletonRows } from "./ui.tsx";
import { Logo } from "./Logo.tsx";
import { Avatar } from "./Team.tsx";
import { personName } from "./team.ts";
import { isTyping } from "./typing.ts";
import { I } from "./icons.tsx";
import { getLang, langLocale, t, uiLocale, useT } from "./i18n.ts";

// English keeps its "en" number format; German uses de-DE.
const loc = () => (getLang() === "en" ? "en" : langLocale());

const money = (x: number) => (x >= 1000 ? `$${Math.round(x).toLocaleString(loc())}` : Number.isInteger(x) ? `$${x}` : `$${x.toFixed(2)}`);
const pct = (x: number) => `${Math.round(x * 100)} %`;
const ago = (at: number) => {
  const h = (Date.now() - at) / 3_600_000;
  return h < 1 ? t("less than an hour ago") : h < 48 ? t("{n} h ago", { n: Math.round(h) }) : t("{n} days ago", { n: Math.round(h / 24) });
};

/** `YYYY-MM` of a date (UTC, like the ledger's days) and the month `by` steps away from it. */
const monthOf = (d: Date) => d.toISOString().slice(0, 7);
const shiftMonth = (m: string, by: number) => monthOf(new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + by, 1)));
const monthName = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString(loc(), { month: "long", year: "numeric", timeZone: "UTC" });
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(loc(), { day: "numeric", month: "short", timeZone: "UTC" });

const VENDOR_NAME: Record<UsageVendor, string> = { claude: "Anthropic", openai: "OpenAI", google: "Google" };
const VENDOR_OF: Record<string, UsageVendor> = { claude: "claude", codex: "openai", antigravity: "google" };

/** Each provider kind keeps its own colour everywhere on the page (the share bars and the day chart): the colour
 *  follows the provider, never its rank. The colours are in web/css/ai-cost.css. */
const COLORED = new Set(["claude", "codex", "antigravity", "openrouter", "anthropic", "ollama", "lmstudio"]);
const pvColor = (kind: string) => (COLORED.has(kind) ? `var(--pv-${kind})` : "var(--ink-faint)"); // design-lint: allow the provider colours of web/css/ai-cost.css, one per kind

/** One badge style for all (neutral); only Local is green (free, on this computer or server). */
const PAID_AS: Record<UsageProvider["paidAs"], { label: string; tone: "neutral" | "ok" }> = {
  subscription: { label: "Subscription", tone: "neutral" }, // i18n-ignore: translated where shown
  perUse: { label: "Pay per use", tone: "neutral" }, // i18n-ignore: translated where shown
  mixed: { label: "Plan + per use", tone: "neutral" }, // i18n-ignore: translated where shown
  local: { label: "Local", tone: "ok" }, // i18n-ignore: translated where shown
};

/** What may be wrong with the plan prices: a vendor's page that can't be read, an old price list, Claude accounts
 *  without a known plan. Shown behind a warning sign on the "Plans" line, not as text on the page. */
function planNotes(s: UsageSummary): string[] {
  const used = [...new Set(s.fees.map((f) => f.vendor ?? "claude"))];
  const broken = used.filter((v) => s.plans[v]?.error);
  const stale = used.filter((v) => s.plans[v]?.stale && s.plans[v].fetched);
  const unknown = s.fees.some((f) => (f.vendor ?? "claude") === "claude" && !f.plan && !s.plans.claude?.error);
  return [
    ...broken.map((v) => t("Plan prices can't be read from {source} right now ({error}). {vendor} subscriptions don't count until an update fixes it.", { source: s.plans[v].source, error: s.plans[v].error ?? "", vendor: VENDOR_NAME[v] })),
    ...stale.map((v) => t("Prices from {date}, the pricing page could not be read ({source}). {vendor} subscriptions count at the last known prices.", { date: new Date(s.plans[v].fetched!).toLocaleDateString(uiLocale()), source: s.plans[v].source, vendor: VENDOR_NAME[v] })),
    ...(unknown ? [s.feesEditable ? t("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. Pick it for each, so the page knows what you pay.") : t("Anthropic doesn't tell Taskdesk the plan of some Claude accounts. An admin can pick it here.")] : []),
  ];
}

function PlanPick({ id, label, plan, plans, setAt, onSaved }: { id: string; label: string; plan: string | null; plans: UsagePlanList["list"]; setAt?: number; onSaved: () => void }) {
  const tr = useT();
  const [err, setErr] = useState("");
  return (
    <Select
      className="aic-plan"
      value={plan ?? ""}
      ariaLabel={tr("Plan of {account}", { account: label })}
      placeholder={tr("Pick plan")}
      invalid={!!err}
      tip={err || (plan ? tr("Set by hand on {date}. Anthropic doesn't say which plan this account has, so it may have changed since (an upgrade or downgrade).", { date: new Date(setAt ?? 0).toLocaleDateString(uiLocale()) }) : tr("The plan this account is on"))}
      onChange={(v) =>
        api
          .usagePlan(id, v || null)
          .then(() => (setErr(""), onSaved()))
          .catch((x: Error) => setErr(x.message))
      }
      options={[...(plan ? [{ value: "", label: tr("Unknown") }] : []), ...plans.map((p) => ({ value: p.id, label: tr("{name} · {cost} a month", { name: p.name, cost: money(p.monthly) }), short: p.name }))]}
    />
  );
}

/** One provider: its mark, name, how it is paid and what it cost; a thin bar of its share under the name. Claude
 *  accounts whose plan Anthropic doesn't say get the plan picker in the row (one account), or behind "Pick plan". */
function ProviderRow({ p, s, actual, onChange }: { p: UsageProvider; s: UsageSummary; actual: boolean; onChange: () => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const vendor = VENDOR_OF[p.kind];
  const fees = vendor ? s.fees.filter((f) => (f.vendor ?? "claude") === vendor) : [];
  const editable = actual && !s.plansPending && p.kind === "claude" && s.feesEditable && !s.plans.claude?.error ? fees.filter((f) => f.source !== "api") : [];
  const unknown = editable.some((f) => !f.plan);
  const as = PAID_AS[p.paidAs];
  const plansTip = fees.map((f) => `${f.label}: ${f.planName ?? f.plan ?? tr("unknown")}${f.monthly === null ? "" : ` (${tr("{cost} a month", { cost: money(f.monthly) })})`}`).join(" · ");
  const tip = [tr("{share} of the total", { share: pct(p.share) }), p.calls ? tr("{n} calls · {cost} at API prices", { n: p.calls.toLocaleString(loc()), cost: money(p.value) }) : "", plansTip].filter(Boolean).join(" · ");
  return (
    <div className="mrow aic-prov">
      <span className="aic-mark" aria-hidden>
        <Logo kind={p.kind} size={16} />
      </span>
      <span className="aic-prov-main">
        <span className="aic-prov-top">
          <span className="aic-prov-name" data-tip={tip}>
            {p.label}
          </span>
          <Badge size="sm" tone={as.tone}>
            {tr(as.label)}
          </Badge>
          <span className="mrow-fill" />
          {editable.length === 1 ? (
            <PlanPick id={editable[0].id} label={editable[0].label} plan={editable[0].plan} plans={s.plans.claude?.list ?? []} setAt={editable[0].setAt} onSaved={onChange} />
          ) : editable.length > 1 ? (
            <Button variant={unknown ? "outline" : "ghost"} size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {unknown ? tr("Pick plan") : tr("Plans")}
            </Button>
          ) : null}
          <b className="aic-cost">{p.paidAs === "local" ? tr("Free") : money(p.cost)}</b>
        </span>
        {p.paidAs !== "local" && <Progress className="aic-bar" size="xs" value={p.share * 100} color={pvColor(p.kind)} label={tr("{share} of the total", { share: pct(p.share) })} tip={tip} />}
        {open && editable.length > 1 && (
          <span className="aic-plans">
            {editable.map((f) => (
              <span key={f.id} className="aic-plan-row">
                <span className="aic-plan-name">{f.label}</span>
                <PlanPick id={f.id} label={f.label} plan={f.plan} plans={s.plans.claude?.list ?? []} setAt={f.setAt} onSaved={onChange} />
              </span>
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

/** One bar per day: the work of the day, stacked by provider in the providers' order (biggest at the bottom); the
 *  day's split on hover. The bars stand in a plot area of their own above the day numbers, with 10 % headroom, so the
 *  tallest day never touches the top and no bar reaches below the baseline. */
function PerDay({ rows, providers }: { rows: UsageBreakdown["perDay"]; providers: UsageProvider[] }) {
  const tr = useT();
  const order = providers.map((p) => p.kind);
  const label = (k: string) => providers.find((p) => p.kind === k)?.label ?? k;
  const max = (Math.max(...rows.map((d) => d.cost), 0) || 1) * 1.1;
  const dense = rows.length > 14;
  return (
    <div className={`aic-days ${dense ? "dense" : ""}`} role="img" aria-label={tr("Cost per day, by provider")}>
      {rows.map((d, i) => {
        const parts = order.filter((k) => (d.byProvider[k] ?? 0) > 0);
        const tip = [`${dayName(d.day)}: ${money(d.cost)}`, ...parts.map((k) => `${label(k)} ${money(d.byProvider[k])}`)].join(" · ");
        const n = Number(d.day.slice(8));
        return (
          <div key={d.day} className="aic-day" data-tip={tip}>
            <span className="aic-plot">
              {d.cost > 0 && (
                <span className="aic-stack" style={{ height: `${(d.cost / max) * 100}%` }}>
                  {parts.map((k) => (
                    <span key={k} style={{ flexGrow: d.byProvider[k], background: pvColor(k) }} />
                  ))}
                </span>
              )}
            </span>
            <span className="aic-day-n">{!dense || n === 1 || n % 7 === 1 || i === rows.length - 1 ? n : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

function ShareRow({ name, lead, share, cost, color, onOpen }: { name: string; lead?: ReactNode; share: number; cost: number; color?: string; onOpen?: () => void }) {
  const tr = useT();
  const body = (
    <>
      {lead}
      <span className="aic-row-name">{name}</span>
      <Progress className="aic-row-bar" size="xs" value={share * 100} color={color} label={tr("{share} of the total", { share: pct(share) })} tip={tr("{share} of the total", { share: pct(share) })} />
      <b className="aic-cost">{money(cost)}</b>
    </>
  );
  return onOpen ? (
    <Button variant="ghost" className="mrow aic-row link" onClick={onOpen}>
      {body}
    </Button>
  ) : (
    <div className="mrow aic-row">{body}</div>
  );
}

const DAYS = [7, 30];
const TASKS_FIRST = 5;

export function UsagePage({ onOpenTask, onLimits }: { onOpenTask?: (id: string) => void; /** opens AI providers, where the limits are */ onLimits?: () => void }) {
  const tr = useT();
  const [days, setDays] = useState(30);
  // A calendar month (YYYY-MM) instead of the last N days; null = the last N days.
  const [month, setMonth] = useState<string | null>(null);
  const thisMonth = monthOf(new Date());
  const [s, setS] = useState<UsageSummary | null>(null);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [actual, setActual] = useState(true);
  const [loading, setLoading] = useState(true);
  const [allTasks, setAllTasks] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setS(null);
    setError("");
    void (async () => {
      let awaitingPlans = false;
      try {
        const first = await api.usage(month ?? days);
        if (!live) return;
        setS(first);
        setLoading(false);
        if (first.plansPending) {
          awaitingPlans = true;
          const complete = await api.usage(month ?? days, true);
          if (!live) return;
          setS(complete);
          if (complete.plansPending) setError(t("Subscription costs are still unavailable."));
        }
      } catch {
        if (live) setError(awaitingPlans ? t("Subscription costs are still unavailable.") : t("Could not load the usage."));
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [days, month, reload]);
  // Keys on this page: D steps through 7 / 30 days, M the month view, ← / → the month before / after, T this month.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (keyAway()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || isTyping(e)) return;
      const k = e.key.toLowerCase();
      if (k === "d") {
        // From the month view D goes back to the last N days; there it steps to the next span.
        if (!month) setDays((d) => DAYS[(DAYS.indexOf(d) + 1) % DAYS.length]);
        setMonth(null);
      } else if (k === "m") setMonth((m) => m ?? thisMonth);
      else if (k === "t" && month) setMonth(thisMonth);
      else if (e.key === "ArrowLeft" && month) setMonth(shiftMonth(month, -1));
      else if (e.key === "ArrowRight" && month && month < thisMonth) setMonth(shiftMonth(month, 1));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [month, thisMonth]);
  const notes = s && !s.plansPending ? planNotes(s) : [];
  const split = actual ? s?.actual ?? s : s;
  const tasks = split?.perTask.filter((x) => x.cost > 0) ?? [];
  const people = s?.scope === "all" && (split?.perPerson.length ?? 0) > 1 ? split!.perPerson : [];
  const providers = !s || actual ? s?.providers ?? [] : s.providers.map((p) => ({
    ...p, cost: p.value, share: s.work ? p.value / s.work : 0,
  })).sort((a, b) => Number(a.paidAs === "local") - Number(b.paidAs === "local") || b.cost - a.cost);
  const workTip = !s?.actual || !actual
    ? tr("Plans count at API prices here, so each day shows how much was done; pay per use counts as paid.")
    : tr("Subscription fees are allocated by recorded usage. Fees without matching usage appear as unassigned.");
  const read = s ? [...new Set(s.fees.map((f) => f.vendor ?? "claude"))].map((v) => (s.plans[v]?.fetched ? tr("{source} (read {ago})", { source: s.plans[v].source, ago: ago(s.plans[v].fetched!) }) : s.plans[v]?.source ?? "")).filter(Boolean).join(", ") : "";
  return (
    <div className="aic">
      <SetTitle title={tr("AI cost")}>
        <Segmented
          as="span"
          label={tr("Period")}
          value={month ? "month" : String(days)}
          onChange={(v) => (v === "month" ? setMonth(month ?? thisMonth) : (setMonth(null), setDays(Number(v))))}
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
      {s?.actual && (
        <Segmented
          as="span"
          label={tr("Cost basis")}
          value={actual ? "actual" : "list"}
          onChange={(v) => setActual(v === "actual")}
          options={[
            { value: "actual", label: tr("Actual cost") },
            { value: "list", label: tr("List price") },
          ]}
        />
      )}
      {error && (
        <p className="muted" role="status">{error} <Button size="sm" variant="ghost" onClick={() => setReload((n) => n + 1)}>{tr("Retry")}</Button></p>
      )}
      {loading && <SkeletonRows rows={4} label={tr("Loading…")} />}
      {!loading && s && split && (
        <>
          <SetGroup
            title={actual ? tr("What you pay") : tr("Value at API prices")}
            tip={actual ? tr("Plans at their list price (from {read}), spread over the {n} days shown, plus the calls paid per use. Discounts, vouchers and credits are not included.", { read, n: s.days }) : undefined}
          >
            <div className="aic-total">
              <b>{money(actual ? s.total.paid : s.work)}</b>
              {actual && <span className="aic-split">
                {tr("Plans {plans} + pay per use {perUse}", { plans: money(s.total.subscriptions), perUse: money(s.total.perUse) })}
                {notes.length > 0 && (
                  <InfoTip warn label={tr("Plan prices")}>
                    {notes.join(" ")}
                  </InfoTip>
                )}
              </span>}
              {actual && s.plansPending && !error && <span className="muted" role="status">{tr("Updating subscription costs…")}</span>}
              {!s.actual && <span className="aic-split">{tr("At pay-per-token API prices this work would cost {cost}.", { cost: money(s.total.cost) })}</span>}
            </div>
          </SetGroup>
          {providers.length > 0 && (
            <SetGroup title={tr("By provider")}>
              {providers.map((p) => (
                <ProviderRow key={p.kind} p={p} s={s} actual={actual} onChange={() => setReload((n) => n + 1)} />
              ))}
            </SetGroup>
          )}
          {split.perDay.some((d) => d.cost > 0) && (
            <SetGroup title={tr("Per day")} tip={workTip}>
              <PerDay rows={split.perDay} providers={providers} />
            </SetGroup>
          )}
          {people.length > 0 && (
            <SetGroup title={tr("Per person")} tip={workTip}>
              {people.map((p) => (
                <ShareRow key={p.id} name={p.label} lead={<Avatar person={p.id === "unknown" ? null : p.id} size={20} />} share={p.share} cost={p.cost} color="var(--ink-muted)" />
              ))}
            </SetGroup>
          )}
          {tasks.length > 0 && (
            <SetGroup title={tr("Per task")} tip={workTip}>
              {(allTasks ? tasks : tasks.slice(0, TASKS_FIRST)).map((x) => (
                <ShareRow key={x.id} name={x.id === "k:unassigned-plan" ? tr("Unassigned subscriptions") : x.label} share={x.share} cost={x.cost} color="var(--ink-muted)" lead={s.scope === "all" && people.length > 0 && x.person ? <Avatar person={x.person} size={16} title={personName(x.person)} /> : undefined} onOpen={onOpenTask && !x.id.includes(":") ? () => onOpenTask(x.id) : undefined} />
              ))}
              {tasks.length > TASKS_FIRST && (
                <Button variant="ghost" size="sm" className="aic-more" onClick={() => setAllTasks((a) => !a)}>
                  {allTasks ? tr("Show less") : tr("Show more")}
                </Button>
              )}
            </SetGroup>
          )}
          <div className="aic-foot">
            {onLimits && (
              <Button variant="ghost" size="sm" onClick={onLimits}>
                {tr("Limits are on AI providers ›")}
              </Button>
            )}
            {s.otherAgents.length > 0 && <span className="aic-uncounted">{tr("Not counted: {agents}. They report no usage.", { agents: s.otherAgents.join(", ") })}</span>}
          </div>
        </>
      )}
    </div>
  );
}
