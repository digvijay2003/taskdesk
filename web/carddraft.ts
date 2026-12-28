/** What the person typed or picked on an open card (the pages of a card with several questions, a card's form) is
 *  kept on this device per card, like the reply box's draft: leaving the task, a reload or closing the app never loses
 *  it. Only an open card reads it back, so an answered card's draft does nothing; drafts older than `KEEP_MS` go.
 *  The iPhone (`CardDrafts` in ios/Dreamshift/MultiAsk.swift) and Android (`CardDrafts` in Drafts.kt) do the same. */

export const KEEP_MS = 30 * 24 * 3600 * 1000;
const PREFIX = "carddraft:";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
const store = (): Store | null => (typeof localStorage === "undefined" ? null : localStorage);

/** The saved value of one part ("pages", "fields") of card `id`, or undefined. */
export function loadCardDraft<T>(id: string, part: string, s: Store | null = store()): T | undefined {
  try {
    const raw = s?.getItem(PREFIX + id + ":" + part);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as { t: number; v: T };
    return v && typeof v === "object" && "v" in v ? v.v : undefined;
  } catch {
    return undefined;
  }
}

/** Saves a part of card `id` (undefined removes it) and drops drafts older than `KEEP_MS`. */
export function saveCardDraft(id: string, part: string, value: unknown, s: Store | null = store(), now = Date.now()): void {
  if (!s) return;
  try {
    const k = PREFIX + id + ":" + part;
    if (value === undefined) s.removeItem(k);
    else s.setItem(k, JSON.stringify({ t: now, v: value }));
    const old: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const key = s.key(i);
      if (!key?.startsWith(PREFIX) || key === k) continue;
      try {
        const t = (JSON.parse(s.getItem(key) ?? "{}") as { t?: number }).t ?? 0;
        if (now - t > KEEP_MS) old.push(key);
      } catch {
        old.push(key);
      }
    }
    old.forEach((key) => s.removeItem(key));
  } catch {
    /* storage full or off: the draft only lives on screen */
  }
}
