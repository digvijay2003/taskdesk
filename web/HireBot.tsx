// Hire a Bot (⇧N, #/bots/new[/<template>]; docs/bots.md "UI"). Two layouts of one page, by the width of the window:
// - wide (catalog): the templates as a searchable list on the left (Blank Bot, then Popular, then by area), the chosen Bot on the right.
// - narrow (two steps): first Blank Bot and the template cards, then one page for the chosen Bot.
// The page asks only for the job and, optionally, where the Bot works (company, team, folder: WhereRow). Name, face,
// wake-ups, how much it does alone and its budget are not asked here: the Bot drafts them and, in its first card,
// shows its plan and asks the open points (botdir.ts builderPrompt). A template is a ready-made job with a usual setup.
import { BotFace } from "./BotFace.tsx";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAttachments } from "./Attach.tsx";
import { useVoice, VoiceBar, VoiceError, VoiceMic, isVoiceKey } from "./Voice.tsx";
import type { Recording } from "./voice.ts";
import { api } from "./api.ts";
import { I } from "./icons.tsx";
import { Page } from "./Page.tsx";
import { AREAS, LEVELS, NEEDS, TEMPLATES, type BotTemplate, type NeedId } from "./Bots.tsx";
import type { HireChosen } from "./botdir.ts";
import { AUTO_FOLDER, FolderPicker } from "./NewSession.tsx";
import { folderName, tildify } from "./md.tsx";
import { t, useT, useTN } from "./i18n.ts";
import { Badge, Button, Card, IconButton } from "./ui.tsx";
import { Button as UiButton } from "./components/ui/button.tsx";
import { Input } from "./components/ui/input.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Label } from "./components/ui/label.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.tsx";
import { inOverlay } from "./typing.ts";

/** Where the Bot works; a field left out: the Bot picks it (company and team only when clear, the folder: its own). */
export type Details = { company?: string; unit?: string; cwd?: string };
/** What Hire a Bot's words come with: the attached files (`compose` lists them under the text), a voice message,
 *  the details the person set and the folder. */
export type BuildExtra = { compose: (text: string) => Promise<string>; rec?: Recording; chosen: HireChosen; cwd?: string };
type OnBuild = (want: string, start: BotTemplate | undefined, extra: BuildExtra) => Promise<void>;

/** A template's usual setup in words; the Bot suggests it in its first card. */
const meta = (b: BotTemplate) => `${t(b.wake)} · ${t(LEVELS[b.level])}${b.budget ? ` · ${t("${n}/mo", { n: b.budget })}` : ""}`;
const POPULAR = TEMPLATES.filter((t) => t.popular);
/** Wide enough for the list next to the editor. Narrow windows and the phone get the two steps. */
const WIDE = "(min-width: 1180px)";

function useWide() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const m = window.matchMedia(WIDE);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

export function HireBot({ start, companies, units, onClose, onBuild }: { start?: BotTemplate; companies: string[]; units: string[]; onClose: () => void; onBuild: OnBuild }) {
  const tr = useT();
  const wide = useWide();
  const need = useNeeds();
  const [tpl, setTpl] = useState<BotTemplate | undefined>(start);
  // Two steps (narrow): the list until something is chosen (Blank Bot or a template). A template from All Bots starts chosen.
  const [chosen, setChosen] = useState(!!start);
  // A template's job shows in the person's language: it is their words to change (the Bot reads them as they are).
  const [want, setWant] = useState(start ? tr(start.job) : "");
  const [det, setDet] = useState<Details>({});
  const [picker, setPicker] = useState<Where | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const files = useAttachments();
  const voice = useVoice((rec) => rec && void go(rec));
  const focusJob = () =>
    setTimeout(() => {
      const el = document.querySelector<HTMLTextAreaElement>(".hire-job");
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  // Picking a template keeps where it works (company, team, folder): that is about the person, not the template.
  const pick = (t?: BotTemplate) => {
    setTpl(t);
    setWant(t ? tr(t.job) : "");
    setPicker(null);
    setChosen(true);
    focusJob();
  };
  const go = async (rec?: Recording) => {
    if (!rec && voice.recording) return void voice.stop().then((r) => r && go(r));
    if (busy || (!want.trim() && !rec)) return;
    setBusy(true);
    setError(null);
    try {
      const { cwd, ...set } = det;
      // A template whose words were rewritten is no start any more: the agent goes by the words.
      await onBuild(want.trim(), tpl && (want.includes(tpl.job.slice(0, 40)) || want.includes(tr(tpl.job).slice(0, 40))) ? tpl : undefined, { compose: files.settled(), chosen: set, ...(cwd?.trim() ? { cwd: cwd.trim() } : {}), ...(rec ? { rec } : {}) });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const list = useMemo(() => [undefined, ...POPULAR, ...AREAS.flatMap((a) => TEMPLATES.filter((t) => t.area === a && !t.popular))], []);
  // The first step's Blank Bot has the focus, so ↵ starts blank and Tab walks the templates.
  const blankRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!wide && !chosen) blankRef.current?.focus();
  }, [wide, chosen]);

  // Keys: Esc closes an open picker, else deletes a recording, else goes back a step (two steps), else closes.
  // ⌃⌥R records; ↵ while recording sends. ⌥↑ ⌥↓ pick the template above or below (wide), also while typing.
  // ⌥C ⌥T ⌥F open the company, team and folder pickers.
  const keys = useRef({ voice, wide, chosen, tpl, onClose, pick, list, picker });
  keys.current = { voice, wide, chosen, tpl, onClose, pick, list, picker };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const k = keys.current;
      // An open company or team popover closes itself on Esc (Radix), the focus back on its pill.
      if (e.key === "Escape" && inOverlay(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (k.picker) {
          setPicker(null);
          focusJob();
        } else if (k.voice.recording) k.voice.cancel();
        else if (!k.wide && k.chosen) setChosen(false);
        else k.onClose();
        return;
      }
      if (k.voice.recording && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        k.voice.toggle();
        return;
      }
      if (isVoiceKey(e) && k.voice.available) {
        e.preventDefault();
        e.stopPropagation();
        k.voice.toggle();
        return;
      }
      const where = e.altKey && !e.metaKey && !e.ctrlKey && (k.wide || k.chosen) ? WHERE_KEYS[e.code] : undefined;
      if (where) {
        e.preventDefault();
        e.stopPropagation();
        setPicker((p) => (p === where ? null : where));
        return;
      }
      if (k.wide && e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const i = k.list.findIndex((t) => t?.id === k.tpl?.id);
        const n = Math.max(0, Math.min(k.list.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
        k.pick(k.list[n]);
        setTimeout(() => document.querySelector(".hire-list .on")?.scrollIntoView({ block: "nearest" }), 0);
      }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  const editor = (
    <div className="hire-editor" {...files.dropProps}>
      {files.overlay}
      <div className="hire-editor-head">
        <span className="hire-bigface">{tpl ? <BotFace face={tpl.face} /> : "✨"}</span>
        <div>
          <b>{tpl ? tr(tpl.name) : tr("Blank Bot")}</b>
          <small>{tpl ? tr(tpl.tagline) : tr("Describe the job in your own words. The Bot works out the rest with you in its chat.")}</small>
        </div>
      </div>
      {tpl?.needs?.length ? <NeedsLine needs={tpl.needs} need={need} /> : null}
      <div className="hire-field">
        <Label htmlFor="hire-job">{tpl ? tr("Its job (change anything)") : tr("What should it take care of?")}</Label>
        {files.chips}
        {files.picker}
        <Textarea
          id="hire-job"
          className="hire-job"
          autoFocus
          rows={5}
          value={want}
          onPaste={files.onPaste}
          onChange={(e) => setWant(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void go();
            }
          }}
          placeholder={tr("e.g. Answer our support mails within an hour and turn repeated questions into help docs")}
          aria-label={tr("What should the Bot do?")}
        />
      </div>
      {voice.recording && <VoiceBar voice={voice} />}
      <VoiceError voice={voice} />
      <WhereRow det={det} setDet={setDet} picker={picker} setPicker={setPicker} companies={companies} units={units} area={tpl?.area} />
      <p className="hire-next" title={tpl ? tr("Its usual setup: {setup}", { setup: meta(tpl) }) : undefined}>
        {tr("Next, in its chat: the Bot shows its plan and asks when to wake up and how much to do alone.")}
      </p>
      {error && <p className="bot-error">{error}</p>}
      <div className="bot-actions">
        <IconButton size="sm" onClick={files.pick} tip={tr("Attach files (or drop or paste them)")} label={tr("Attach files")}>
          <I.clip />
        </IconButton>
        <VoiceMic voice={voice} />
        <span style={{ flex: 1 }} />
        <Button busy={busy} variant="primary" disabled={(!want.trim() && !voice.recording) || busy} onClick={() => void go()} kbd="↵">
          {busy ? tr("Starting…") : tpl ? tr("Create {name}", { name: tr(tpl.name) }) : tr("Create Bot")}</Button>
      </div>
    </div>
  );

  if (wide) return <Catalog tpl={tpl} pick={pick} need={need} onClose={onClose}>{editor}</Catalog>;
  if (!chosen)
    return (
      <Page title={tr("Hire a Bot")} lede={tr("A Bot is a teammate with a standing job: it wakes up on its own and asks you only when it must. Start blank, or from a ready-made Bot you can adjust.")} onBack={onClose} className="bot-page hire-wide">
        <Card size="sm" ref={blankRef} className="hire-blank" onClick={() => pick()} data-tip={tr("Start blank · ↵")}>
          <span className="hire-card-face">✨</span>
          <span className="hire-card-main">
            <b>{tr("Blank Bot")}</b>
            <span className="hire-card-tag">{tr("Describe any job in your own words. The Bot works out its name, schedule and how much it does alone with you in its chat.")}</span>
          </span>
          <span className="hire-blank-go">{tr("Start →")}</span>
        </Card>
        <div className="hire-tplhead">
          <b>{tr("Templates")}</b>
          <span>{tr("Ready-made Bots. Pick one, then change anything before you create it.")}</span>
        </div>
        {[["Popular", POPULAR] as const, ...AREAS.map((a) => [a, TEMPLATES.filter((t) => t.area === a && !t.popular)] as const)].map(([a, ts]) =>
          ts.length ? (
            <section key={a} className="hire-area">
              <h3 className="hire-h3">{tr(a)}</h3>
              <div className="hire-grid">
                {ts.map((t) => (
                  <Card size="sm" key={t.id} className="hire-card" onClick={() => pick(t)}>
                    <span className="hire-card-face"><BotFace face={t.face} /></span>
                    <span className="hire-card-main">
                      <b>{tr(t.name)}</b>
                      <span className="hire-card-tag">{tr(t.tagline)}</span>
                      <NeedBadge t={t} need={need} />
                    </span>
                  </Card>
                ))}
              </div>
            </section>
          ) : null,
        )}
      </Page>
    );
  return (
    <Page title={tr("Hire a Bot")} onBack={() => setChosen(false)} className="bot-page">
      <UiButton variant="link" className="hire-link hire-change" onClick={() => setChosen(false)} data-tip={tr("Back to Blank Bot and the templates · esc")}>
        {tr("← All templates")}
      </UiButton>
      {editor}
    </Page>
  );
}

/** Wide: the template list on the left (Blank Bot, Popular, then by area), the editor on the right. */
function Catalog({ tpl, pick, need, onClose, children }: { tpl?: BotTemplate; pick: (t?: BotTemplate) => void; need: NeedState; onClose: () => void; children: ReactNode }) {
  const tr = useT();
  const [q, setQ] = useState("");
  const hit = (t: BotTemplate) => !q || `${t.name} ${t.area} ${t.tagline} ${t.job} ${tr(t.name)} ${tr(t.area)} ${tr(t.tagline)} ${tr(t.job)}`.toLowerCase().includes(q.toLowerCase());
  const groups = [["Popular", POPULAR.filter(hit)] as const, ...AREAS.map((a) => [a, TEMPLATES.filter((t) => t.area === a && !t.popular && hit(t))] as const)];
  const none = groups.every(([, ts]) => !ts.length);
  return (
    <Page title={tr("Hire a Bot")} lede={tr("A Bot is a teammate with a standing job: it wakes up on its own and asks you only when it must. Start blank, or pick a ready-made Bot on the left and change anything.")} onBack={onClose} className="bot-page hire-wider">
      <div className="hire-split">
        <aside className="hire-list" aria-label={tr("Templates")}>
          <Input className="hire-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search templates")} aria-label={tr("Search templates")} />
          <button type="button" className={`hire-item${!tpl ? " on" : ""}`} onClick={() => pick()} data-tip={tr("⌥↑ ⌥↓ move through the list")}>
            <span>✨</span> <span className="hire-item-name">{tr("Blank Bot")}</span>
          </button>
          {groups.map(([a, ts]) =>
            ts.length ? (
              <div key={a} className="hire-list-group">
                <small className="hire-list-sub">{tr(a)}</small>
                {ts.map((t) => (
                  <button type="button" key={t.id} className={`hire-item${tpl?.id === t.id ? " on" : ""}`} onClick={() => pick(t)} title={tr(t.tagline)}>
                    <span className="hire-item-face"><BotFace face={t.face} /></span> <span className="hire-item-name">{tr(t.name)}</span>
                    <NeedBadge t={t} need={need} short />
                  </button>
                ))}
              </div>
            ) : null,
          )}
          {none && <p className="hire-none">{tr("No template fits. Start with Blank Bot and describe it.")}</p>}
        </aside>
        {children}
      </div>
    </Page>
  );
}

/** Connectors and the GitHub sign-in, to tell which templates are ready. `null` while loading or when it cannot be read. */
type NeedState = ((n: NeedId) => boolean) | null;
function useNeeds(): NeedState {
  const [names, setNames] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.allSettled([api.kitConnectors(), api.connectors(), api.setupItems()]).then(([kit, local, setup]) => {
      if (!live) return;
      const got: string[] = [];
      if (kit.status === "fulfilled") got.push(...(kit.value?.connectors ?? []).filter((c) => c.state === "registered").map((c) => c.name));
      if (local.status === "fulfilled") got.push(...(local.value?.servers ?? []).map((s) => s.name));
      if (setup.status === "fulfilled" && (setup.value?.items ?? []).some((i) => i.id === "github" && i.state === "done")) got.push("github");
      setNames(kit.status === "rejected" && local.status === "rejected" ? null : got.map((n) => n.toLowerCase()));
    });
    return () => {
      live = false;
    };
  }, []);
  return useMemo(() => (names ? (n: NeedId) => NEEDS[n].match.some((m) => names.some((x) => x.startsWith(m))) : null), [names]);
}

const missingOf = (t: BotTemplate, need: NeedState) => (need ? (t.needs ?? []).filter((n) => !need(n)) : []);

/** "Ready" when all it works with is connected, else "Needs Sentry"; nothing while unknown or when it needs nothing. */
function NeedBadge({ t, need, short }: { t: BotTemplate; need: NeedState; short?: boolean }) {
  const tr = useT();
  if (!need || !t.needs?.length) return null;
  const miss = missingOf(t, need);
  if (!miss.length) return <Badge tone="ok" className="hire-badge" title={tr("Works with {what}: connected", { what: t.needs.map((n) => tr(NEEDS[n].label)).join(", ") })}>{tr("Ready")}</Badge>;
  const words = miss.map((n) => tr(NEEDS[n].label)).join(", ");
  return (
    <Badge className="hire-badge" title={tr("Needs {what}. The Bot helps you connect it.", { what: words })}>
      {short ? tr("Needs setup") : tr("Needs {what}", { what: words })}
    </Badge>
  );
}

/** Under the template's head: what it works with, and what is not connected yet. */
function NeedsLine({ needs, need }: { needs: NeedId[]; need: NeedState }) {
  const tr = useT();
  const tn = useTN();
  const list = needs.map((n, i) => {
    const ok = need?.(n);
    return (
      <span key={n}>
        {i ? ", " : ""}
        <b className={ok ? "ok" : need ? "miss" : ""}>{tr(NEEDS[n].label)}{ok ? " ✓" : ""}</b>
      </span>
    );
  });
  return (
    <p className="hire-needs">
      {need && needs.some((n) => !need(n)) ? tn("Works with {list}. Not connected yet: the Bot helps you connect it in its chat.", { list }) : tn("Works with {list}.", { list })}
    </p>
  );
}

type Where = "company" | "unit" | "cwd";
const WHERE_KEYS: Record<string, Where> = { KeyC: "company", KeyT: "unit", KeyF: "cwd" };

/** Where it works: company, team and folder as three pills, each with a picker (search, Automatic, the names in use,
 *  suggestions, or a new name). All optional. */
function WhereRow({ det, setDet, picker, setPicker, companies, units, area }: { det: Details; setDet: (f: (d: Details) => Details) => void; picker: Where | null; setPicker: (p: Where | null) => void; companies: string[]; units: string[]; area?: string }) {
  const tr = useT();
  const put = (d: Partial<Details>) => {
    setDet((was) => ({ ...was, ...d }));
    setPicker(null);
  };
  const [folders, setFolders] = useState<{ path: string; recent: boolean }[]>([]);
  useEffect(() => {
    api.folders().then(setFolders, () => {});
  }, []);
  const teamIdeas = [...new Set([area, ...AREAS].filter((a): a is string => !!a))].filter((a) => !units.includes(a));
  const pillBtn = (w: Where, label: string, value: string | undefined, shown: string, key: string, rest: Record<string, unknown> = {}) => (
    <Button variant="ghost" size="sm" className={`pill${picker === w ? " on" : ""}${value ? " set" : ""}`} tip={`${tr(label)} · ⌥${key}`} {...rest}>
      <span className="hire-where-label">{tr(label)}</span> {shown}
      <span className="caret" />
    </Button>
  );
  const pill = (w: Where, label: string, value: string | undefined, shown: string, key: string) =>
    w === "cwd" ? (
      <span className="hire-where-slot">
        <Popover open={picker === "cwd"} onOpenChange={(o) => setPicker(o ? "cwd" : null)}>
          <PopoverTrigger asChild>{pillBtn(w, label, value, shown, key)}</PopoverTrigger>
          <PopoverContent className="pick-pop" aria-label={tr("Choose a folder")} onOpenAutoFocus={(e) => e.preventDefault()}>
            <FolderPicker folders={folders} current={det.cwd ?? AUTO_FOLDER} onClose={() => setPicker(null)} onPick={(p) => put({ cwd: p === AUTO_FOLDER ? undefined : p })} />
          </PopoverContent>
        </Popover>
      </span>
    ) : (
      // Company and team: a popover with a search field and the list (Radix: Esc, a click outside, focus back).
      <span className="hire-where-slot">
      <Popover open={picker === w} onOpenChange={(o) => setPicker(o ? w : null)}>
        <PopoverTrigger asChild>{pillBtn(w, label, value, shown, key)}</PopoverTrigger>
        <PopoverContent className="hire-pick" aria-label={w === "company" ? tr("Choose a company") : tr("Choose a team")}>
          <ChoosePicker
            what={w === "company" ? "company" : "team"}
            current={value}
            autoHint={tr("The Bot sets one when the job makes it clear")}
            sections={
              w === "company"
                ? [{ title: tr("In use"), items: [...new Set([value, ...companies].filter((c): c is string => !!c && c !== "Personal"))] }, { title: "", items: ["Personal"] }]
                : [{ title: tr("In use"), items: [...new Set([value, ...units].filter((u): u is string => !!u))] }, { title: tr("Suggestions"), items: teamIdeas.filter((u) => u !== value) }]
            }
            newHint={w === "unit" ? tr("Use / for a subteam, e.g. Engineering / Platform") : undefined}
            onPick={(v) => put(w === "company" ? { company: v } : { unit: v })}
          />
        </PopoverContent>
      </Popover>
      </span>
    );
  return (
    <div className="hire-where">
      <span className="hire-where-head">{tr("Where it works")} <small>{tr("optional")}</small></span>
      <div className="hire-where-pills">
        {pill("company", "Company", det.company, det.company === "Personal" ? tr("Personal") : det.company ?? tr("Automatic"), "C")}
        {pill("unit", "Team", det.unit, det.unit ?? tr("Automatic"), "T")}
        {pill("cwd", "Folder", det.cwd, det.cwd ? folderName(det.cwd) : tr("Automatic"), "F")}
      </div>
      {det.cwd && <small className="hire-where-path">{tildify(det.cwd)}</small>}
    </div>
  );
}

/** A small searchable list for company or team: Automatic, the sections, and "Use “…”" for a new name. ↑↓ ↵ esc. */
function ChoosePicker({ what, current, autoHint, sections, newHint, onPick }: { what: "company" | "team"; current?: string; autoHint: string; sections: { title: string; items: string[] }[]; newHint?: string; onPick: (v?: string) => void }) {
  const tr = useT();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const needle = q.trim().toLowerCase();
  const all = sections.flatMap((s) => s.items);
  type Row = { value?: string; section: string; typed?: boolean };
  const rows: Row[] = [
    ...(q.trim() && !all.some((x) => x.toLowerCase() === needle) ? [{ value: q.trim().replace(/\s*\/\s*/g, " / "), section: "", typed: true }] : []),
    ...(!needle || "automatic".includes(needle) || tr("Automatic").toLowerCase().includes(needle) ? [{ value: undefined, section: "" }] : []),
    ...sections.flatMap((s) => s.items.filter((x) => !needle || x.toLowerCase().includes(needle) || (x === "Personal" && tr(x).toLowerCase().includes(needle))).map((x) => ({ value: x, section: s.title }))),
  ];
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(".pick-row.on")?.scrollIntoView({ block: "nearest" });
  }, [active]);
  let last = "";
  return (
    <>
      <Input
        bare
        className="pick-search"
        aria-label={what === "company" ? tr("Search, or type a new company") : tr("Search, or type a new team")}
        placeholder={what === "company" ? tr("Search, or type a new company") : tr("Search, or type a new team")}
        value={q}
        spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(rows.length - 1, a + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            const r = rows[active];
            if (r) onPick(r.value);
          }
        }}
      />
      <div className="pick-list" ref={listRef}>
        {rows.map((r, i) => {
          const head = r.section && r.section !== last ? r.section : null;
          if (r.section) last = r.section;
          return (
            <div key={`${r.typed ? "new:" : ""}${r.value ?? "auto"}`}>
              {head && <div className="pick-section">{head}</div>}
              <button type="button" className={`pick-row ${i === active ? "on" : ""}`} onMouseEnter={() => setActive(i)} onClick={() => onPick(r.value)}>
                {r.typed ? <I.plus /> : null}
                <span className="pick-name">{r.typed ? tr("Use “{name}”", { name: r.value ?? "" }) : r.value === "Personal" ? tr("Personal") : r.value ?? tr("Automatic")}</span>
                <span className="pick-path">{r.typed ? newHint ?? (what === "company" ? tr("A new company") : tr("A new team")) : r.value === undefined ? autoHint : ""}</span>
                {r.value === current && !r.typed && (
                  <span className="pick-check">
                    <I.check />
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
