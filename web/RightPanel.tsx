// The right panel beside the chat, like Claude's desktop app: each open tool (preview, browser, changes, files, an
// opened file, terminal, background jobs, details) is a tab with an icon, a name and a ×. "+" at the end of the strip
// (and the + key) opens the launcher with every tool and its key; a panel open without a tab shows the same list in
// its middle. The tools' bodies are App's children here: they stay mounted while another tab shows (the preview's page,
// the browser's connection and the terminal's session live on). The rules are in paneltabs.ts.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { api } from "./api.ts";
import { splitDiff } from "./sidepane.ts";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { Button, CloseX, IconButton, Kbd } from "./ui.tsx";
import { ariaKeys } from "./keys.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { toolOf, type TabId, type Tool } from "./paneltabs.ts";

/** A tool in the launcher. `extra`: what it has now (Changes: +N −M, Background jobs: how many run). */
export type LauncherItem = { id: Tool; label: string; icon: ReactNode; keys?: string; extra?: ReactNode; run: () => void };
export type PanelTab = { id: TabId; label: string; icon: ReactNode; title?: string };

/** The + key opens the launcher through this event (App.tsx). */
export const OPEN_LAUNCHER = "taskdesk:panel-launcher";

type Props = {
  /** Nothing to show: the panel takes no column (display: contents), but its children stay mounted. */
  off?: boolean;
  tabs: PanelTab[];
  /** The tab on screen; null: the launcher alone (an open panel without a tab). */
  active: TabId | null;
  /** Details and background jobs need little room: the details panel's width. */
  narrow: boolean;
  items: LauncherItem[];
  launcher: boolean;
  setLauncher: (open: boolean) => void;
  onPick: (id: TabId) => void;
  onClose: (id: TabId) => void;
  /** Closes the panel (all its tabs stay for the next time). None on New task (only the docked browser shows there). */
  onHide?: () => void;
  /** Over the whole window, tabs included (⇧V); `onFull` toggles it. */
  full?: boolean;
  onFull?: () => void;
  children: ReactNode;
};

export function RightPanel({ off = false, tabs, active, narrow, items, launcher, setLauncher, onPick, onClose, onHide, full = false, onFull, children }: Props) {
  const tr = useT();
  const strip = useRef<HTMLDivElement>(null);
  // ← → (and Home, End) move between the tabs while one has the focus, like any tab strip.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const btns = Array.from(strip.current?.querySelectorAll<HTMLButtonElement>(".rp-tab-name") ?? []);
    const at = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    const next = btns[(to + btns.length) % btns.length];
    next.focus();
    next.click();
  };
  const list = (inMenu: boolean) =>
    items.map((it) =>
      inMenu ? (
        <DropdownMenuItem key={it.id} onSelect={it.run} aria-keyshortcuts={ariaKeys(it.keys)}>
          {it.icon} {it.label}
          {it.extra && <span className="rp-extra">{it.extra}</span>}
          {it.keys && <Kbd hint>{it.keys}</Kbd>}
        </DropdownMenuItem>
      ) : (
        <Button key={it.id} variant="outline" className="rp-launch" icon={it.icon} kbd={it.keys} onClick={() => { setLauncher(false); it.run(); }}>
          <span className="rp-launch-label">{it.label}</span>
          {it.extra && <span className="rp-extra">{it.extra}</span>}
        </Button>
      ),
    );
  return (
    <aside className={`rpanel${off ? " off" : full ? " full" : narrow ? " narrow" : ""}`} aria-label={off ? undefined : tr("Side panel")}>
      <div className="preview-head rp-strip">
        <div className="rp-tabs" role="tablist" aria-label={tr("Open tools")} ref={strip} onKeyDown={onKey}>
          {tabs.map((t) => (
            <span key={t.id} data-tool={toolOf(t.id)} className={`rp-tab${t.id === active ? " on" : ""}`}>
              <Button variant="ghost" size="sm" className="rp-tab-name" role="tab" aria-selected={t.id === active} tabIndex={t.id === active ? 0 : -1} onClick={() => onPick(t.id)} title={t.title ?? t.label}>
                {t.icon}
                <span>{t.label}</span>
              </Button>
              <CloseX label={tr("Close {name}", { name: t.label })} tip={t.id === active ? tr("Close {name} · −", { name: t.label }) : undefined} className="rp-tab-x" onClick={() => onClose(t.id)} />
            </span>
          ))}
        </div>
        {/* The + menu, also while the panel has no tab yet (the same list stands in its middle then). Picking a tool from
            the middle closes it first (`setLauncher(false)`): a menu left open (it is modal) kept the page from taking clicks. */}
        {items.length > 0 && <DropdownMenu open={launcher && !off} onOpenChange={(v) => setLauncher(v && !off)}>
          <DropdownMenuTrigger asChild>
            <IconButton className="rp-add" tip={tr("Open a tool · +")} label={tr("Open a tool")}>
              <I.plus />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="rp-menu" aria-label={tr("Open a tool")}>
            {list(true)}
          </DropdownMenuContent>
        </DropdownMenu>}
        {onFull && !off && (
          <IconButton className="rp-full" onClick={onFull} tip={full ? tr("Back next to the chat · ⇧V or Esc") : tr("Full screen · ⇧V")} label={full ? tr("Exit full screen") : tr("Full screen")}>
            {full ? <I.shrink /> : <I.expand />}
          </IconButton>
        )}
        {onHide && (
          <IconButton className="rp-hide" onClick={onHide} tip={tr("Close the side panel")} label={tr("Close the side panel")}>
            <I.close />
          </IconButton>
        )}
      </div>
      <div className="rp-body">
        {children}
        {!off && active === null && (
          <div className="rp-empty" role="group" aria-label={tr("Open a tool")}>
            <p className="rp-empty-title">{tr("Open a tool")}</p>
            <div className="rp-launch-group">{list(false)}</div>
          </div>
        )}
      </div>
    </aside>
  );
}

/** The task folder's uncommitted +N −M for the launcher, read while `on` (the launcher shows). */
export function useChangeCounts(taskId: string | null, on: boolean) {
  const [counts, setCounts] = useState<{ taskId: string; adds: number; dels: number; files: number } | null>(null);
  useEffect(() => {
    if (!on || !taskId) return;
    let live = true;
    api.changes(taskId).then(
      (c) => {
        if (!live || !c.repo) return;
        const diffs = splitDiff(c.diff);
        setCounts({ taskId, adds: diffs.reduce((n, f) => n + f.adds, 0), dels: diffs.reduce((n, f) => n + f.dels, 0), files: c.files.length });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [taskId, on]);
  return counts && counts.taskId === taskId ? counts : null;
}
