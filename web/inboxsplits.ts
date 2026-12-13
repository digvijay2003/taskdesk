// Split inbox, like Superhuman's (docs/inbox.md "Splits"): the Inbox view as tabs across the top of the list,
// "Important 3 · Other 12 · Slack 4". Every open conversation shows in exactly one split. Pure, shared by the page
// (web/InboxPage.tsx) and the service (server/inbox.ts keeps the person's own list next to `rules`). Tested in
// inboxsplits.test.ts.
//
// A split is one of:
//   important  what needs the person: the agent's Needs you and Drafts ready
//   other      everything no other split takes (always there, one of it)
//   channel    one kind of channel (slack, telegram, …): `value` is the channel
//   query      a search (inboxsearch.ts), e.g. `from:github.com`: `value` is the query
// Which split a conversation goes to: the channel and search splits first, in tab order (the first that matches wins),
// then Important, then Other. Inside a split the list keeps the agent's groups (Needs you, Drafts ready, …).
import { channelName, viewThreads, type InboxSource, type InboxThread } from "./inbox-rules.ts";
import { matchThread, parseSearch, searchesLocally, type InboxSearch } from "./inboxsearch.ts";

export type SplitKind = "important" | "other" | "channel" | "query";
export type InboxSplit = {
  id: string;
  kind: SplitKind;
  /** The person's own name; none: the default one (`splitLabel`). */
  name?: string;
  /** channel: the channel (slack); query: the search. */
  value?: string;
};

export const MAX_SPLITS = 12;
export const SPLIT_NAME_MAX = 40;
export const SPLIT_QUERY_MAX = 300;
const KINDS: SplitKind[] = ["important", "other", "channel", "query"];
const ID = /^[a-z0-9-]{1,40}$/;

/** gmail and outlook are mail like `email`. */
export const channelKind = (c: string) => (c === "gmail" || c === "outlook" || c === "mail" ? "email" : c);

/** The splits before the person changed any: Important, Other, and one per other kind of channel when there is more
 *  than one kind (mail stays in Important and Other). */
export function defaultSplits(sources: Pick<InboxSource, "channel">[]): InboxSplit[] {
  const kinds = [...new Set(sources.map((s) => channelKind(s.channel)))];
  const out: InboxSplit[] = [
    { id: "important", kind: "important" },
    { id: "other", kind: "other" },
  ];
  if (kinds.length > 1) for (const k of kinds) if (k !== "email") out.push({ id: `ch-${k}`, kind: "channel", value: k });
  return out;
}

/** The splits the page shows: the person's own list, else the defaults; Other is always there. */
export function splitsOf(saved: InboxSplit[] | null | undefined, sources: Pick<InboxSource, "channel">[]): InboxSplit[] {
  if (!saved?.length) return defaultSplits(sources);
  return saved.some((s) => s.kind === "other") ? saved : [...saved, { id: "other", kind: "other" }];
}

/** A split's name as shown: the person's own, else Important / Other (translated by `tr`), the channel's name, or the search. */
export function splitLabel(s: InboxSplit, tr: (k: string) => string = (k) => k): string {
  if (s.name) return s.name;
  if (s.kind === "important") return tr("Important");
  if (s.kind === "other") return tr("Other");
  if (s.kind === "channel") return channelName(s.value ?? "");
  return s.value ?? "";
}

/** Checks a list the page sends (POST /api/inbox/splits) and gives it back clean; throws with the reason. */
export function cleanSplits(v: unknown): InboxSplit[] {
  if (!Array.isArray(v)) throw new Error("splits must be a list"); // i18n-ignore: an API error of the service
  if (v.length > MAX_SPLITS) throw new Error(`at most ${MAX_SPLITS} splits`); // i18n-ignore: an API error of the service
  const out: InboxSplit[] = [];
  const ids = new Set<string>();
  for (const raw of v) {
    const x = (raw ?? {}) as Record<string, unknown>;
    const id = String(x.id ?? "");
    if (!ID.test(id) || ids.has(id)) throw new Error(`bad or repeated split id: ${id.slice(0, 40)}`); // i18n-ignore: an API error of the service
    const kind = x.kind as SplitKind;
    if (!KINDS.includes(kind)) throw new Error(`split kind must be one of ${KINDS.join(", ")}`); // i18n-ignore: an API error of the service
    if ((kind === "important" || kind === "other") && out.some((s) => s.kind === kind)) throw new Error(`only one ${kind} split`); // i18n-ignore: an API error of the service
    const s: InboxSplit = { id, kind };
    const name = typeof x.name === "string" ? x.name.replace(/\s+/g, " ").trim().slice(0, SPLIT_NAME_MAX) : "";
    if (name) s.name = name;
    if (kind === "channel") {
      const c = typeof x.value === "string" ? channelKind(x.value.trim().toLowerCase()) : "";
      if (!/^[a-z0-9_-]{1,30}$/.test(c)) throw new Error("a channel split needs its channel"); // i18n-ignore: an API error of the service
      s.value = c;
    }
    if (kind === "query") {
      const q = typeof x.value === "string" ? x.value.trim().slice(0, SPLIT_QUERY_MAX) : "";
      if (!searchesLocally(parseSearch(q))) throw new Error("a search split needs a search the Inbox can check, e.g. from:example.com"); // i18n-ignore: an API error of the service
      s.value = q;
    }
    ids.add(id);
    out.push(s);
  }
  if (!out.some((s) => s.kind === "other")) out.push({ id: ids.has("other") ? "other-1" : "other", kind: "other" });
  return out;
}

type Matcher = { id: string; test: (t: InboxThread) => boolean };

function matchers(splits: InboxSplit[], sources: Pick<InboxSource, "id" | "channel">[], now: number): Matcher[] {
  const channelOf = new Map(sources.map((s) => [s.id, channelKind(s.channel)]));
  const specific: Matcher[] = [];
  for (const s of splits) {
    if (s.kind === "channel") specific.push({ id: s.id, test: (t) => channelOf.get(t.source) === s.value });
    if (s.kind === "query") {
      const q: InboxSearch = parseSearch(s.value ?? "");
      specific.push({ id: s.id, test: (t) => matchThread(t, q, now) });
    }
  }
  const imp = splits.find((s) => s.kind === "important");
  if (imp) specific.push({ id: imp.id, test: (t) => t.state === "needs" || t.state === "draft" });
  return specific;
}

/** Which split a conversation shows in. */
export function splitOf(t: InboxThread, splits: InboxSplit[], sources: Pick<InboxSource, "id" | "channel">[], now: number): string {
  return matchers(splits, sources, now).find((m) => m.test(t))?.id ?? splits.find((s) => s.kind === "other")?.id ?? "other";
}

/** Every split's conversations, in the Inbox's order (the agent's groups, newest first in each). `source`: one channel only. */
export function splitLists<T extends InboxThread>(threads: T[], splits: InboxSplit[], sources: Pick<InboxSource, "id" | "channel">[], now: number, source?: string | null): Map<string, T[]> {
  const out = new Map<string, T[]>(splits.map((s) => [s.id, []]));
  const ms = matchers(splits, sources, now);
  const rest = splits.find((s) => s.kind === "other")?.id ?? "other";
  if (!out.has(rest)) out.set(rest, []);
  for (const t of viewThreads(threads, "inbox", now, source) as T[]) out.get(ms.find((m) => m.test(t))?.id ?? rest)!.push(t);
  return out;
}

/** The split shown: the one picked, else the first that has something, else the first. */
export function currentSplit(splits: InboxSplit[], picked: string | null | undefined, lists?: Map<string, unknown[]>): InboxSplit {
  return splits.find((s) => s.id === picked) ?? splits.find((s) => (lists?.get(s.id)?.length ?? 0) > 0) ?? splits[0];
}

/** Tab and ⇧Tab: the next or previous split, round. */
export function stepSplit(splits: InboxSplit[], cur: string, d: 1 | -1): string {
  const i = splits.findIndex((s) => s.id === cur);
  if (!splits.length) return cur;
  return splits[(i + d + splits.length) % splits.length].id;
}

// ---- The person's edits (each gives a new list) ----

/** A new split from a search; its id from the time (unique within the list). */
export function addQuerySplit(splits: InboxSplit[], q: string, name?: string, now = Date.now()): InboxSplit[] {
  let id = `q-${now.toString(36)}`;
  for (let i = 1; splits.some((s) => s.id === id); i++) id = `q-${now.toString(36)}-${i}`;
  const s: InboxSplit = { id, kind: "query", value: q.trim() };
  if (name?.trim()) s.name = name.trim().slice(0, SPLIT_NAME_MAX);
  // In front of Other, so the tabs read Important · …mine… · Other when Other is last.
  const at = splits.length && splits[splits.length - 1].kind === "other" ? splits.length - 1 : splits.length;
  return [...splits.slice(0, at), s, ...splits.slice(at)];
}

export function renameSplit(splits: InboxSplit[], id: string, name: string): InboxSplit[] {
  const n = name.replace(/\s+/g, " ").trim().slice(0, SPLIT_NAME_MAX);
  return splits.map((s) => {
    if (s.id !== id) return s;
    const { name: _old, ...rest } = s;
    return n ? { ...rest, name: n } : rest;
  });
}

/** Moves a split one place left (-1) or right (1). */
export function moveSplit(splits: InboxSplit[], id: string, d: 1 | -1): InboxSplit[] {
  const i = splits.findIndex((s) => s.id === id);
  const j = i + d;
  if (i < 0 || j < 0 || j >= splits.length) return splits;
  const out = [...splits];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/** Other stays: it holds what no other split takes. */
export const canRemoveSplit = (s: InboxSplit) => s.kind !== "other";
export const removeSplit = (splits: InboxSplit[], id: string): InboxSplit[] => splits.filter((s) => s.id !== id || !canRemoveSplit(s));
