// The right panel beside the chat, like Claude's desktop app: each open tool (preview, browser, changes, files, an
// opened file, terminal, background jobs, details) is a tab with an icon, a name and a ×. "+" at the end of the strip
// (and the + key) opens the launcher with every tool and its key; a panel open without a tab shows the same list in
// its middle. The tools' bodies are App's children here: they stay mounted while another tab shows (the preview's page,
// the browser's connection and the terminal's session live on). The rules are in paneltabs.ts.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { api } from "./api.ts";
import { splitDiff } from "./sidepane.ts";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { Button, CloseX, IconButton, Kbd } from "./ui.tsx";
import { ariaKeys } from "./keys.ts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu.tsx";
import { moveTab, tabDropIndex, toolOf, type TabId, type Tool } from "./paneltabs.ts";

type Slot = { x: number; w: number };
type TabDrag = {
  id: TabId;
  from: number;
  pointer: number;
  touch: boolean;
  started: boolean;
  timer: number | null;
  sx: number;
  sy: number;
  px: number;
  py: number;
  slots: Slot[];
};

const LONG_PRESS = 350;
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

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
  /** Reorders the open tabs (drag and drop or ⌥← / ⌥→). */
  onReorder?: (order: TabId[]) => void;
  /** Closes the panel (all its tabs stay for the next time). None on New task (only the docked browser shows there). */
  onHide?: () => void;
  /** Over the whole window, tabs included (⇧V); `onFull` toggles it. */
  full?: boolean;
  onFull?: () => void;
  children: ReactNode;
};

export function RightPanel({ off = false, tabs, active, narrow, items, launcher, setLauncher, onPick, onClose, onReorder, onHide, full = false, onFull, children }: Props) {
  const tr = useT();
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<TabDrag | null>(null);
  const [dragOrder, setDragOrder] = useState<{ id: TabId; order: TabId[] } | null>(null);
  const dragOrderRef = useRef(dragOrder);
  dragOrderRef.current = dragOrder;
  const before = useRef(new Map<TabId, number>());
  const suppressClick = useRef(false);
  const refocus = useRef<TabId | null>(null);
  const unlisten = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    if (drag.current?.timer) clearTimeout(drag.current.timer);
    unlisten.current?.();
  }, []);

  const ids = tabs.map((t) => t.id);
  const byId = new Map(tabs.map((t) => [t.id, t]));
  const shownTabs: PanelTab[] = dragOrder
    ? [
        ...dragOrder.order.map((id) => byId.get(id)).filter((t): t is PanelTab => !!t),
        ...tabs.filter((t) => !dragOrder.order.includes(t.id)),
      ]
    : tabs;
  const shownKey = shownTabs.map((t) => t.id).join("\0");

  const tabEls = () => Array.from(strip.current?.querySelectorAll<HTMLElement>(":scope > .rp-tab") ?? []);
  const remember = () => tabEls().forEach((el) => before.current.set(el.dataset.tab as TabId, el.offsetLeft));
  const follow = () => {
    const d = drag.current;
    const el = d && tabEls().find((x) => x.dataset.tab === d.id);
    if (!d?.started || !el) return;
    const home = d.slots[d.from];
    const first = d.slots[0];
    const last = d.slots[d.slots.length - 1];
    const targetX = Math.max(first.x, Math.min(last.x + last.w - home.w, home.x + (d.px - d.sx)));
    el.style.transform = `translateX(${targetX - el.offsetLeft}px)`;
  };

  // FLIP animation: tabs that shifted slide smoothly into their new slots while the dragged tab stays under the pointer.
  useLayoutEffect(() => {
    const slide = !reducedMotion();
    for (const el of tabEls()) {
      const id = el.dataset.tab as TabId;
      const was = before.current.get(id);
      if (was == null || (drag.current?.started && drag.current.id === id)) continue;
      const dx = was - el.offsetLeft;
      if (!slide || !dx) continue;
      el.style.transition = "none";
      el.style.transform = `translateX(${dx}px)`;
      requestAnimationFrame(() => {
        el.style.transition = "";
        el.style.transform = "";
      });
    }
    before.current.clear();
    follow();
    if (refocus.current) {
      const target = tabEls().find((x) => x.dataset.tab === refocus.current);
      target?.querySelector<HTMLButtonElement>(".rp-tab-name")?.focus();
      refocus.current = null;
    }
  }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cancel touch scrolling while a tab is being dragged on a touch screen.
  useEffect(() => {
    const el = strip.current;
    if (!el) return;
    const stop = (e: TouchEvent) => {
      if (drag.current?.started) e.preventDefault();
    };
    el.addEventListener("touchmove", stop, { passive: false });
    return () => el.removeEventListener("touchmove", stop);
  }, []);

  const lift = () => {
    const d = drag.current;
    if (!d) return;
    d.started = true;
    d.slots = tabEls().map((el) => ({ x: el.offsetLeft, w: el.offsetWidth }));
    if (d.touch) navigator.vibrate?.(8);
    dragOrderRef.current = { id: d.id, order: ids };
    setDragOrder(dragOrderRef.current);
    follow();
  };

  const endDrag = (commit: boolean) => {
    const d = drag.current;
    if (!d) return;
    if (d.timer) clearTimeout(d.timer);
    drag.current = null;
    unlisten.current?.();
    unlisten.current = null;
    if (!d.started) return;
    suppressClick.current = true;
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    const el = tabEls().find((x) => x.dataset.tab === d.id);
    if (el) {
      el.style.transition = reducedMotion() ? "none" : "";
      el.style.transform = "";
    }
    const order = dragOrderRef.current?.order ?? ids;
    const changed = order.length === ids.length && order.some((x, i) => x !== ids[i]);
    if (!commit && changed) remember();
    dragOrderRef.current = null;
    setDragOrder(null);
    if (commit && changed) onReorder?.(order);
  };

  const onTabPointerDown = (e: PointerEvent<HTMLSpanElement>, id: TabId, i: number) => {
    if (!onReorder || tabs.length < 2 || e.button !== 0 || drag.current) return;
    if ((e.target as HTMLElement).closest(".rp-tab-x")) return;
    const el = strip.current;
    if (!el) return;
    const touch = e.pointerType !== "mouse";
    const box = el.getBoundingClientRect();
    const x = e.clientX - box.left + el.scrollLeft;
    const y = e.clientY - box.top;
    drag.current = { id, from: i, pointer: e.pointerId, touch, started: false, timer: null, sx: x, sy: y, px: x, py: y, slots: [] };
    const pointer = e.pointerId;
    const onMove = (ev: globalThis.PointerEvent) => dragHandlers.current.move(ev);
    const onUp = (ev: globalThis.PointerEvent) => ev.pointerId === pointer && dragHandlers.current.end(true);
    const onCancel = (ev: globalThis.PointerEvent) => ev.pointerId === pointer && dragHandlers.current.end(false);
    const onEsc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        dragHandlers.current.end(false);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onEsc, true);
    unlisten.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onEsc, true);
    };
    if (touch) drag.current.timer = window.setTimeout(() => dragHandlers.current.lift(), LONG_PRESS);
  };

  const onTabPointerMove = (e: globalThis.PointerEvent) => {
    const d = drag.current;
    const el = strip.current;
    if (!d || !el || e.pointerId !== d.pointer) return;
    const box = el.getBoundingClientRect();
    d.px = e.clientX - box.left + el.scrollLeft;
    d.py = e.clientY - box.top;
    const far = Math.hypot(d.px - d.sx, d.py - d.sy);
    if (!d.started) {
      if (d.touch) {
        if (far > 8) endDrag(false);
        return;
      }
      if (far < 4) return;
      lift();
    }
    e.preventDefault();
    const order = moveTab(ids, d.from, tabDropIndex(d.slots, d.from, d.px - d.sx));
    const cur = dragOrderRef.current?.order ?? ids;
    if (order.length !== cur.length || order.some((x, i) => x !== cur[i])) {
      remember();
      dragOrderRef.current = { id: d.id, order };
      setDragOrder(dragOrderRef.current);
    } else {
      follow();
    }
  };

  const dragHandlers = useRef({ move: onTabPointerMove, end: endDrag, lift });
  dragHandlers.current = { move: onTabPointerMove, end: endDrag, lift };

  // Keep the active tab scrolled into view when opening a new tool or stepping through tabs with the keyboard.
  useEffect(() => {
    if (off || !active) return;
    const el = strip.current?.querySelector<HTMLElement>(".rp-tab.on");
    if (!el) return;
    el.scrollIntoView({ inline: "nearest", block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  }, [active, off, tabs.length]);
  // ← → (and Home, End) move between the tabs while one has the focus; ⌥← / ⌥→ reorders the focused tab.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const btns = Array.from(strip.current?.querySelectorAll<HTMLButtonElement>(".rp-tab-name") ?? []);
    const at = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    if (onReorder && e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      e.stopPropagation();
      const id = ids[at];
      const next = moveTab(ids, at, at + (e.key === "ArrowLeft" ? -1 : 1));
      if (next !== ids) {
        remember();
        refocus.current = id;
        onReorder(next);
      }
      return;
    }
    const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? btns.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    const next = btns[(to + btns.length) % btns.length];
    next.focus();
    next.click();
  };
  const list = (inMenu: boolean) =>
    items.map((it, i) =>
      inMenu ? (
        <DropdownMenuItem key={it.id} onSelect={it.run} aria-keyshortcuts={ariaKeys(it.keys)}>
          {it.icon} {it.label}
          {it.extra && <span className="rp-extra">{it.extra}</span>}
          {it.keys && <Kbd hint>{it.keys}</Kbd>}
        </DropdownMenuItem>
      ) : (
        <Button
          key={it.id}
          variant="outline"
          className="rp-launch"
          style={{ "--rp-i": i } as CSSProperties}
          icon={it.icon}
          kbd={it.keys}
          onClick={() => { setLauncher(false); it.run(); }}
        >
          <span className="rp-launch-label">{it.label}</span>
          {it.extra && <span className="rp-extra">{it.extra}</span>}
        </Button>
      ),
    );
  return (
    <aside className={`rpanel${off ? " off" : full ? " full" : narrow ? " narrow" : ""}`} aria-label={off ? undefined : tr("Side panel")}>
      <div className="preview-head rp-strip">
        <div className={`rp-tabs${dragOrder ? " dragging" : ""}`} role="tablist" aria-label={tr("Open tools")} ref={strip} onKeyDown={onKey}>
          {shownTabs.map((t) => (
            <span
              key={t.id}
              data-tab={t.id}
              data-tool={toolOf(t.id)}
              className={`rp-tab${t.id === active ? " on" : ""}${dragOrder?.id === t.id ? " lifted" : ""}`}
              draggable={false}
              onPointerDown={(e) => onTabPointerDown(e, t.id, ids.indexOf(t.id))}
              onContextMenu={(e) => drag.current?.touch && e.preventDefault()}
            >
              <Button
                variant="ghost"
                size="sm"
                className="rp-tab-name"
                role="tab"
                aria-selected={t.id === active}
                tabIndex={t.id === active ? 0 : -1}
                draggable={false}
                onClick={() => {
                  if (suppressClick.current) return;
                  onPick(t.id);
                }}
                title={t.title ?? t.label}
              >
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
