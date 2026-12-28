// The setup wizard's top bar (web/SetupShell.tsx): which level fits. Pure, so web/setupbar.test.ts runs it.
/** The top bar's levels, widest first (CSS in web/css/setup-wizard.css). */
export const FITS = ['full', 'mark', 'compact', 'short', 'stack'] as const;
export type Fit = (typeof FITS)[number];
type Box = { left: number; right: number };

/** True when the phases (or their short text) touch the brand, the right group or the bar's edges at this level. */
export function crowded(bar: Box, mid: Box | null, brand: Box | null, right: Box | null, gap = 12): boolean {
  if (!mid) return false;
  if (mid.left < bar.left - 0.5 || mid.right > bar.right + 0.5) return true;
  if (brand && brand.right + gap > mid.left) return true;
  if (right && right.left - gap < mid.right) return true;
  return false;
}
