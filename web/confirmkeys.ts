// The keys of a `stay` confirm dialog (web/ConfirmDialog.tsx, the setup's "Finish setup later?"): Esc stays (Radix),
// Enter takes the action unless a button has the focus (then Enter is that button's own click), ⌘↵ / Ctrl+↵ always.

/** Whether this key takes the action of a `stay` dialog. `onButton`: the key comes from a focused button. */
export function confirmsByKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, onButton: boolean): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.altKey) return false;
  return e.metaKey || e.ctrlKey || !onButton;
}
