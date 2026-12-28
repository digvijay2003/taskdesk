// Handlers that keep their identity while the code behind them changes (the "latest ref" pattern, like react.dev's
// useEffectEvent but for props): a memo component (TaskRow.tsx, Chat.tsx) that gets them does not draw again just
// because its parent made new closures, and a call still runs the parent's newest closure. Which handlers are there is
// part of the identity: a handler that turns into undefined (or back) gives a new object, because a component may show
// a button only while its handler is there.
import { useMemo, useRef } from "react";

type Handlers = Record<string, ((...args: never[]) => unknown) | undefined>;

/** `fns` with each function swapped for one that never changes and calls the newest `fns[key]`. */
export function useStableHandlers<T extends Handlers>(fns: T): T {
  const ref = useRef(fns);
  ref.current = fns;
  const shape = Object.keys(fns)
    .filter((k) => typeof fns[k] === "function")
    .join(" ");
  return useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const k of shape ? shape.split(" ") : []) out[k] = (...args: never[]) => ref.current[k]?.(...args);
    return out as T;
  }, [shape]);
}
