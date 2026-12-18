// Keyboard up/down navigation (j/k, ArrowUp/ArrowDown) across the sidebar's main list and open bottom drawers.
// Pure, tested in sidebarnav.test.ts.

export interface SidebarNavState<T extends { id: string }> {
  rowSel: string | null;
  delta: number;
  mainRows: readonly T[];
  openDrawers: readonly (readonly T[])[];
  lastIndex: number;
  mainFilter?: (t: T) => boolean;
}

/**
 * Pick the next row for j/k or ArrowDown/ArrowUp.
 * When the selected chat is only in an open bottom drawer (Later, Scheduled, Archived, Ended Bots),
 * stay inside that drawer instead of jumping back to the main list.
 */
export function stepSidebar<T extends { id: string }>({
  rowSel,
  delta,
  mainRows,
  openDrawers,
  lastIndex,
  mainFilter,
}: SidebarNavState<T>): T | null {
  const mainIdx = rowSel ? mainRows.findIndex((t) => t.id === rowSel) : -1;
  if (mainIdx === -1 && rowSel) {
    for (const rows of openDrawers) {
      const i = rows.findIndex((t) => t.id === rowSel);
      if (i !== -1) {
        const n = rows.length;
        return rows[(((i + delta) % n) + n) % n];
      }
    }
  }
  const n = mainRows.length;
  if (!n) return null;
  const from = mainIdx === -1 ? lastIndex - (delta > 0 ? 1 : 0) : mainIdx;
  const at = (j: number) => mainRows[((j % n) + n) % n];
  if (mainFilter) {
    for (let s = 1; s <= n; s++) {
      const t = at(from + delta * s);
      if (mainFilter(t)) return t;
    }
    return null;
  }
  return at(from + delta);
}
