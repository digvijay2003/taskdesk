// Whether the open chat's reply box is open (App.tsx openComposer / closeComposer). A small store, not App state:
// opening the box used to re-render the whole app, the sidebar with every chat included, which showed as a pause on
// the click with a few hundred chats. Now only `ComposingGate`, around the open chat, re-renders.
import { cloneElement, type ReactElement, useSyncExternalStore } from "react";

let open = false;
const subs = new Set<() => void>();
const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => void subs.delete(fn);
};

/** Whether the reply box is open now (for handlers and effects: reading it does not re-render). */
export const composingNow = () => open;

export function setComposingNow(v: boolean) {
  if (v === open) return;
  open = v;
  for (const fn of subs) fn();
}

export const useComposing = () => useSyncExternalStore(subscribe, composingNow);

/** The open chat with the reply box state: its `composing` prop is open here or already true (the phone always shows the
 *  box). Only this re-renders when the box opens or closes. */
export function ComposingGate({ children }: { children: ReactElement<{ composing: boolean }> }) {
  const open = useComposing();
  return open && !children.props.composing ? cloneElement(children, { composing: true }) : children;
}
