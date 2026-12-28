// Live accesses with End now (server/liveaccess.ts, rules in liveaccess.ts): what the person approved that still
// runs, one block per kind on its Settings page (Connectors: Account access now; Passwords and keys: Website logins
// now; Your computer: Computer access now), the same blocks as the phone apps'. Approving stays on the phone and the
// computer's own dialog; ending only takes rights away, so it is here too. ⌫ ends the row under the pointer (else the
// first); ⌘K lists one "End now" per live access (useLiveAccesses in App).
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type LiveAccess } from "./api.ts";
import { Button } from "./ui/parts.tsx";
import { Notice } from "./ui.tsx";
import { SetGroup, SetRow } from "./Settings.tsx";
import { useT } from "./i18n.ts";
import { keyAway } from "./surface.tsx";
import { clock as approvalClock } from "./approval.ts";
import { isTyping } from "./typing.ts";
import { endTarget, liveLine, liveName, ofKind, type LiveKind } from "./liveaccess.ts";
import { MAC_EVENT, SITE_LOGINS_EVENT } from "./Mac.tsx";

// One list for the whole app (the pages and the palette), loaded once and on every change.
let list: LiveAccess[] = [];
const subs = new Set<() => void>();
const set = (next: LiveAccess[]) => ((list = next), subs.forEach((f) => f()));
let loading: Promise<void> | null = null;
export const reloadLive = () => (loading ??= api.approvalsLive().then((r) => set(r.live)).catch(() => {}).finally(() => (loading = null)));

/** The person's live accesses, kept current: on a change of their approvals, when the computer connects or leaves,
 *  and every 30 s (a time runs out). */
export function useLiveAccesses(): LiveAccess[] {
  useEffect(() => {
    void reloadLive();
    const t = setInterval(() => void reloadLive(), 30_000);
    window.addEventListener(SITE_LOGINS_EVENT, reloadLive);
    window.addEventListener(MAC_EVENT, reloadLive);
    return () => {
      clearInterval(t);
      window.removeEventListener(SITE_LOGINS_EVENT, reloadLive);
      window.removeEventListener(MAC_EVENT, reloadLive);
    };
  }, []);
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => list,
  );
}

/** Ends one access now; the list follows from the answer. */
export async function endLive(a: LiveAccess): Promise<void> {
  const r = await api.approvalsEnd(a.kind, a.id);
  set(r.live);
}

// "14:32" today, else with its day ("tomorrow 9:00"): your computer can be opened for up to 24 h, and "until 09:30"
// for tomorrow morning read as an access that was already over.
const clock = (ms: number) => approvalClock(ms);

/** One kind's block on its page; nothing while none of that kind is live. */
export function LiveAccesses({ kind }: { kind: LiveKind }) {
  const tr = useT();
  const rows = ofKind(useLiveAccesses(), kind);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hovered = useRef<string | null>(null);
  const end = useCallback(
    (a: LiveAccess) => {
      setBusy(a.id);
      setError(null);
      endLive(a)
        .catch((e) => setError((e as Error).message))
        .finally(() => setBusy(null));
    },
    [],
  );
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key !== "Backspace" || keyAway() || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const a = endTarget(rowsRef.current, hovered.current);
      if (!a) return;
      e.preventDefault();
      end(a);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [end]);
  if (!rows.length) return null;
  const titles: Record<LiveKind, string> = { account: tr("Account access now"), login: tr("Website logins now"), computer: tr("Computer access now") };
  return (
    <SetGroup title={titles[kind]} note={tr("Approved and still running. End now takes it back at once; the agent asks again if it still needs it.")}>
      {rows.map((a, i) => (
        <div key={a.id} className="live-access" onMouseEnter={() => (hovered.current = a.id)} onMouseLeave={() => hovered.current === a.id && (hovered.current = null)}>
          <SetRow label={liveName(a, tr)} status={liveLine(a, tr, clock)}>
            <Button size="sm" variant="danger" busy={busy === a.id} kbd={i === 0 ? "⌫" : undefined} tip={tr("End this access now: the agent loses it at once (⌫ ends the row under the pointer)")} onClick={() => end(a)}>
              {tr("End now")}
            </Button>
          </SetRow>
        </div>
      ))}
      {error && <Notice tone="danger" inline>{error}</Notice>}
    </SetGroup>
  );
}
