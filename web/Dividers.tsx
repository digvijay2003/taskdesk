import { memo, useCallback, useEffect, useState } from "react";
import { PANES, OLD_DOCK_KEY, dragWidth, giveOf, keyWidth, readWidth, type PaneId } from "./panes.ts";
import { useT } from "./i18n.ts";

// The draggable vertical dividers between the app's columns: sidebar | chat, chat | details panel, and the left
// edge of the right panel (RightPanel.tsx: its tabs). Rendered once in the app; each
// handle sits over the edge of the column it resizes (found in the page, so a pane needs nothing of its own) and
// sets that column's CSS variable (panes.ts). Drag, ← → (⇧ for bigger steps), Home; double-click resets. The sidebar's
// edge hides the sidebar instead on a click without a drag, or ↵ when focused (the action of ⌘B; ⌘K › Reset column widths
// resets it).

// The right panel takes the details panel's width (and divider) while Details or Background jobs shows, else the
// pane's. The setup checklist is a `.panel` of its own; Settings beside the chat is a `.preview`.
const SELECTORS: Record<PaneId, string> = {
  side: ".app > .side",
  panel: ".app > .rpanel.narrow, .app > .panel",
  pane: ".app > .rpanel:not(.off):not(.narrow), .app > .preview:not([hidden]):not(.full)",
};
const ORDER: PaneId[] = ["side", "panel", "pane"];

const root = () => document.documentElement;

/** Put the kept widths in place (once, at start). */
export function applyKeptWidths(store: Storage = localStorage) {
  const old = store.getItem(OLD_DOCK_KEY);
  if (old && !store.getItem(PANES.pane.key)) store.setItem(PANES.pane.key, old);
  if (old) store.removeItem(OLD_DOCK_KEY);
  for (const id of ORDER) {
    const w = readWidth(id, store.getItem(PANES[id].key));
    if (w) {
      root().style.setProperty(PANES[id].cssVar, `${w}px`);
      if (id === "pane") root().style.setProperty("--pane-w-zero", "0px");
    }
  }
}

type Edge = { id: PaneId; x: number; top: number; height: number; width: number };

function shownRect(el: Element | null): DOMRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 1 || r.height < 1) return null;
  const s = getComputedStyle(el);
  if (s.visibility === "hidden" || s.display === "none") return null;
  return r;
}

function edges(): Edge[] {
  const app = document.querySelector(".app");
  // The phone has one column; a pane in full screen covers the others.
  if (!app || app.classList.contains("phone") || app.querySelector(".preview.full")) return [];
  const out: Edge[] = [];
  for (const id of ORDER) {
    const r = shownRect(document.querySelector(SELECTORS[id]));
    if (!r) continue;
    out.push({ id, x: PANES[id].edge === "right" ? r.right : r.left, top: r.top, height: r.height, width: r.width });
  }
  return out;
}

function chatWidth(): number {
  return document.querySelector(".app > main")?.getBoundingClientRect().width ?? 0;
}

/** Room the other columns can give the pane: only the docked browser's layout lets the sidebar and the details panel
 *  shrink to their minimums for it (styles.css, "docked right of the chat"); elsewhere only the chat gives room. */
function giveFor(id: PaneId): number {
  if (id !== "pane" || !document.querySelector(".app.with-browser")) return 0;
  const cols: { id: PaneId; width: number }[] = [];
  for (const other of ["side", "panel"] as const) {
    const r = shownRect(document.querySelector(SELECTORS[other]));
    if (r) cols.push({ id: other, width: r.width });
  }
  return giveOf(cols);
}

function setWidth(id: PaneId, w: number | null) {
  if (w === null) {
    root().style.removeProperty(PANES[id].cssVar);
    if (id === "pane") root().style.removeProperty("--pane-w-zero");
    localStorage.removeItem(PANES[id].key);
  } else {
    root().style.setProperty(PANES[id].cssVar, `${w}px`);
    if (id === "pane") root().style.setProperty("--pane-w-zero", "0px");
    localStorage.setItem(PANES[id].key, String(w));
  }
}

/** Every column back to the layout's own width (⌘K "Reset column widths"). */
export function resetWidths() {
  for (const id of ORDER) setWidth(id, null);
}

/** A press that moves less than this (px) is a click, not a drag. */
const CLICK_SLOP = 3;

export const Dividers = memo(function Dividers({ onSideClick }: { onSideClick?: () => void }) {
  const tr = useT();
  const [list, setList] = useState<Edge[]>([]);
  const [drag, setDrag] = useState<PaneId | null>(null);

  const measure = useCallback(() => {
    setList((prev) => {
      const next = edges();
      const same = prev.length === next.length && prev.every((e, i) => e.id === next[i].id && e.x === next[i].x && e.top === next[i].top && e.height === next[i].height);
      return same ? prev : next;
    });
  }, []);

  useEffect(() => {
    document.body.classList.remove("pane-dragging");
    applyKeptWidths();
    let frame = 0;
    const later = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        measure();
      });
    };
    const app = document.querySelector(".app");
    const ro = new ResizeObserver(later);
    const kids = new MutationObserver(later);
    const watch = () => {
      ro.disconnect();
      kids.disconnect();
      if (!app) return;
      ro.observe(app);
      for (const c of Array.from(app.children)) {
        ro.observe(c);
        kids.observe(c, { attributes: true, attributeFilter: ["class", "hidden", "style"] });
      }
    };
    watch();
    // Columns come and go (preview, panel, browser) and change class or `hidden`.
    const mo = new MutationObserver(() => {
      watch();
      later();
    });
    if (app) mo.observe(app, { childList: true, attributes: true, attributeFilter: ["class", "hidden"] });
    window.addEventListener("resize", later);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      mo.disconnect();
      kids.disconnect();
      window.removeEventListener("resize", later);
    };
  }, [measure]);

  const onDown = (e: React.PointerEvent<HTMLDivElement>, edge: Edge) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const start = edge.width;
    const x0 = e.clientX;
    const chat = chatWidth();
    const give = giveFor(edge.id);
    setDrag(edge.id);
    document.body.classList.add("pane-dragging");
    let last = start;
    let moved = false;
    const move = (ev: PointerEvent) => {
      // The button was let go somewhere we did not see: end the drag, so the resize cursor never sticks.
      if (ev.buttons === 0) return up();
      if (!moved && Math.abs(ev.clientX - x0) < CLICK_SLOP) return;
      moved = true;
      last = dragWidth(edge.id, start, x0, ev.clientX, chat, give);
      root().style.setProperty(PANES[edge.id].cssVar, `${last}px`);
    };
    const up = (ev?: Event) => {
      document.body.classList.remove("pane-dragging");
      window.removeEventListener("blur", up);
      el.removeEventListener("lostpointercapture", up);
      setDrag(null);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      // A click without a move keeps the layout's own width.
      if (last !== start) setWidth(edge.id, last);
      measure();
      // A click on the sidebar's edge hides the sidebar.
      if (!moved && ev?.type === "pointerup" && edge.id === "side") onSideClick?.();
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
    window.addEventListener("blur", up);
  };

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>, edge: Edge) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Enter" && edge.id === "side" && onSideClick) {
      e.preventDefault();
      e.stopPropagation();
      onSideClick();
      // The edge goes with the sidebar: the focus moves to the sidebar button top left, which brings it back.
      document.querySelector<HTMLElement>(".frame-nav button")?.focus();
      return;
    }
    const w = keyWidth(edge.id, edge.width, e.key, e.shiftKey, chatWidth(), giveFor(edge.id));
    if (w === null) return;
    e.preventDefault();
    e.stopPropagation();
    setWidth(edge.id, w);
  };

  return (
    <>
      {list.map((edge) => {
        const p = PANES[edge.id];
        return (
          <div
            key={edge.id}
            className={`col-divider${drag === edge.id ? " dragging" : ""}`}
            data-divider={edge.id}
            style={{ left: edge.x, top: edge.top, height: edge.height }}
            role="separator"
            aria-orientation="vertical"
            aria-label={tr(p.label)}
            aria-valuenow={Math.round(edge.width)}
            aria-valuemin={p.min}
            aria-valuemax={p.max}
            tabIndex={0}
            title={edge.id === "side" && onSideClick ? tr("Drag to resize · click hides the sidebar · ⌘B") : tr("Drag to resize · double-click resets · ← → when focused")}
            onPointerDown={(e) => onDown(e, edge)}
            onDoubleClick={edge.id === "side" && onSideClick ? undefined : () => {
              setWidth(edge.id, null);
              measure();
            }}
            onKeyDown={(e) => onKey(e, edge)}
          />
        );
      })}
    </>
  );
});
