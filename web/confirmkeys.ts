// The keys of a `stay` confirm dialog (web/ConfirmDialog.tsx, the setup's "Finish setup later?"): Esc stays (Radix),
// Enter takes the action, ⌘↵ / Ctrl+↵ always.

/** Whether this key takes the action of a `stay` dialog. `onButton`: the key is the focused button's own (`ownEnter`). */
export function confirmsByKey(e: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }, onButton: boolean): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.altKey) return false;
  return e.metaKey || e.ctrlKey || !onButton;
}
