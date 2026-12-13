// The right panel's tabs (RightPanel.tsx), like Claude's desktop app: each open tool is a tab; several stay open at
// once and keep their state while another one shows. Kept per task (`panelTabs` in local storage). Pure, tested in
// paneltabs.test.ts.
import type { Pane } from "./sidepane.ts";

/** The tools of the panel. A file opened from Changes or Files is a tab of its own: `file:<path>`. */
export type Tool = "preview" | "browser" | "changes" | "files" | "terminal" | "jobs" | "details";
export type TabId = Tool | `file:${string}`;
/** One task's panel. `open` with no tab: the panel shows the launcher in its middle (the "+" key on a closed panel);
 *  not `open` with tabs: the person hid the panel (its × at the right), and its tabs come back with the next open. */
export type PanelTabs = { tabs: TabId[]; active: TabId | null; open: boolean };

export const TOOLS: Tool[] = ["preview", "browser", "changes", "files", "terminal", "jobs", "details"];
export const CLOSED: PanelTabs = { tabs: [], active: null, open: false };

export const fileTab = (path: string): TabId => `file:${path}`;
export const filePath = (id: TabId): string | null => (id.startsWith("file:") ? id.slice(5) : null);
const isTab = (v: unknown): v is TabId => typeof v === "string" && ((TOOLS as string[]).includes(v) || (v.startsWith("file:") && v.length > 5));

/** Tools that need little room (a list, not a page): the panel takes the details panel's width for them. */
export const isNarrow = (id: TabId | null) => id === "details" || id === "jobs";

/** Open a tab, or focus it when it is open already. A new tab goes to the end of the strip. */
export function openTab(s: PanelTabs, id: TabId): PanelTabs {
  const tabs = s.tabs.includes(id) ? s.tabs : [...s.tabs, id];
  return { tabs, active: id, open: true };
}

/** Close a tab. When it was the active one, its right neighbour shows, else its left one. The last tab closes the panel. */
export function closeTab(s: PanelTabs, id: TabId): PanelTabs {
  const at = s.tabs.indexOf(id);
  if (at < 0) return s;
  const tabs = s.tabs.filter((t) => t !== id);
  if (!tabs.length) return { tabs, active: null, open: false };
  const active = s.active === id ? tabs[Math.min(at, tabs.length - 1)] : s.active;
  return { tabs, active, open: true };
}

/** A key (V, D, F, T, ⌘\\): closes its tab when that one shows, else opens or focuses it. `shown`: the tab on screen. */
export function toggleTab(s: PanelTabs, id: TabId, shown: TabId | null): PanelTabs {
  return shown === id ? closeTab(s, id) : openTab(s, id);
}

/** The panel open with its launcher in the middle (no tab yet), or its tabs as they were. */
export const showPanel = (s: PanelTabs): PanelTabs => ({ ...s, open: true });
/** Hide the panel; its tabs stay for the next open. */
export const hidePanel = (s: PanelTabs): PanelTabs => ({ ...s, open: false });

/** Only the tabs whose tool is there now (`avail`): a panel whose last real tab closes, closes, and "+" on it shows
 *  the launcher, not tabs that cannot show (Details in a narrow window, a closed browser). */
export function keepOnly(s: PanelTabs, avail: (id: TabId) => boolean): PanelTabs {
  const tabs = s.tabs.filter(avail);
  if (tabs.length === s.tabs.length) return s;
  const active = s.active && tabs.includes(s.active) ? s.active : tabs[tabs.length - 1] ?? null;
  return { tabs, active, open: s.open && tabs.length > 0 };
}

/**
 * The tabs that show: the task's own, in their order, only those whose tool is there now (`avail`: a closed preview,
 * an ended terminal or a closed browser has no tab); then `extra` ones the task does not have yet (the docked browser
 * shows on every task).
 */
export function visibleTabs(s: PanelTabs, avail: (id: TabId) => boolean, extra: TabId[] = []): TabId[] {
  const own = s.tabs.filter(avail);
  return [...own, ...extra.filter((id) => !own.includes(id) && avail(id))];
}

/** The tab on screen: the active one when it shows, else the last one that shows (the newest), else none. */
export function activeTab(s: PanelTabs, visible: TabId[]): TabId | null {
  if (s.active && visible.includes(s.active)) return s.active;
  return visible.length ? visible[visible.length - 1] : null;
}

/** What the panel shows: its tabs, the launcher alone (open with none), or nothing (no column; also while hidden). */
export function panelMode(s: PanelTabs, visible: TabId[]): "tabs" | "empty" | null {
  if (!s.open && s.tabs.length) return null;
  if (visible.length) return "tabs";
  return s.open && !s.tabs.length ? "empty" : null;
}

/**
 * A task without a kept panel: what it had open before the tabs, so nothing is lost. The preview (open), the side
 * pane's Changes, Files and opened files (in their order), and the details panel when it is on (the person's own
 * pick per device). The preview shows when it is there (it was on top before), else the side pane's tab, else details.
 */
export function restore(had: { preview?: boolean; pane?: Pane | null; details?: boolean }): PanelTabs {
  const tabs: TabId[] = [];
  if (had.preview) tabs.push("preview");
  const paneTabs = (had.pane?.tabs ?? []).map((t) => (t.kind === "file" ? fileTab(t.path) : t.kind));
  for (const id of paneTabs) if (!tabs.includes(id)) tabs.push(id);
  if (had.details) tabs.push("details");
  if (!tabs.length) return CLOSED;
  const paneActive = had.pane ? paneTabs[had.pane.active] ?? paneTabs[0] : undefined;
  const active = had.preview ? "preview" : paneActive ?? tabs[0];
  return { tabs, active, open: true };
}

/** At most this many tasks keep their panel in local storage (the oldest go first). */
export const KEEP = 300;

/** The kept panels from local storage; anything broken is dropped, never thrown. */
export function readAll(raw: string | null): Record<string, PanelTabs> {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const out: Record<string, PanelTabs> = {};
  for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const tabs = Array.isArray(o.tabs) ? [...new Set(o.tabs.filter(isTab))] : [];
    const active = isTab(o.active) && tabs.includes(o.active) ? o.active : tabs[tabs.length - 1] ?? null;
    out[id] = { tabs, active, open: typeof o.open === "boolean" ? o.open : tabs.length > 0 };
  }
  return out;
}

/** For local storage: the newest `keep` tasks (insertion order: a task changed last is written last). */
export function writeAll(all: Record<string, PanelTabs>, keep = KEEP): string {
  const entries = Object.entries(all);
  return JSON.stringify(Object.fromEntries(entries.slice(Math.max(0, entries.length - keep))));
}

/** One task's panel changed: it moves to the end, so `writeAll` keeps the newest. */
export function setOne(all: Record<string, PanelTabs>, id: string, s: PanelTabs): Record<string, PanelTabs> {
  const next = { ...all };
  delete next[id];
  next[id] = s;
  return next;
}
