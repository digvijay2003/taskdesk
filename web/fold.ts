// How much of a top bar folds into its ⋯ menu (HeadMenu.tsx) at its current width. A bar's buttons are 30px with a
// 4px gap; `fixed` is everything else it needs (paddings, an address field at a usable width). Level 0: every
// button shows; 1: the first group folds; 2: the second group folds too. Used by the local browser's bar
// (Artifact.tsx) so its buttons never run out of the pane (tested in fold.test.ts).
import { useLayoutEffect, useState, type RefObject } from "react";

export const BUTTON_W = 34;

/** `shown`: buttons at level 0; `first`, `second`: how many fold at level 1 and 2 (the ⋯ button takes one place). */
export function foldLevel(width: number, bar: { fixed: number; shown: number; first: number; second: number }): 0 | 1 | 2 {
  if (!(width > 0)) return 0; // not laid out yet (hidden tab): keep the full bar, it is measured again when shown
  const need = (buttons: number) => bar.fixed + buttons * BUTTON_W;
  if (width >= need(bar.shown)) return 0;
  if (bar.first > 0 && width >= need(bar.shown - bar.first + 1)) return 1;
  return bar.first + bar.second > 0 ? 2 : 0;
}

/** The width of `ref`'s element, kept up to date (0 until it is laid out). */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setW(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}
