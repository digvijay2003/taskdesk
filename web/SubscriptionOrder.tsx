// Your subscriptions (server/fallback.ts): the person's ready subscriptions (Claude, ChatGPT through Codex, Google through
// Antigravity, xAI through Grok Build) in their order. Automatic picks among them, and when one runs out the next takes over: in this order, or
// the one with the most usage left (`fallback.by`). Pay-per-use providers and local models never do by themselves.
// One group for the Models page (shared server) and ⇧A (one computer).
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from "react";
import { api, logoKey, type Fallback, type ProviderStatus } from "./api.ts";
import { Logo } from "./Logo.tsx";
import { I } from "./icons.tsx";
import { RowMenu } from "./RowMenu.tsx";
import { moveInOrder } from "./team.ts";
import { record } from "./undo.ts";
import { useT } from "./i18n.ts";
import { Segmented } from "./ui.tsx";
import { byRoom, roomOf } from "./suborder.ts";

export const FALLBACK_INFO: Record<
  Fallback["by"],
  { label: string; tip: string }
> = {
  // English here (the keys); translated where they show.
  order: {
    // i18n-ignore
    label: "Your order",
    // i18n-ignore
    tip: "Automatic starts on the first subscription with room; at a limit the next one takes over · O",
  },
  room: {
    // i18n-ignore
    label: "Most room left",
    // i18n-ignore
    tip: "Automatic starts on the subscription with the most usage left; at a limit the one with the most left takes over · O",
  },
};

/** The ready subscriptions of `subs` (the server's order), Claude by its accounts. Pure. */
export function readySubscriptions(
  subs: string[],
  providers: Pick<ProviderStatus, "id" | "ready">[],
  claudeReady: boolean,
): string[] {
  return subs.filter(
    (id) =>
      (id === "claude" && claudeReady) ||
      !!providers.find((p) => p.id === id)?.ready,
  );
}

export type OrderHandle = { toggle: () => void };

type OrderArgs = {
  providers: ProviderStatus[];
  claudeReady: boolean;
  rev?: unknown;
  /** Room left on the Claude account new tasks use (%), for the live order of "Most room left". */ claudeRoom?: number | null;
  /** Preloaded subscription list and fallback setting (e.g. from /api/providers?fast=1); skips redundant fetches. */
  initialSubs?: string[];
  initialFallback?: Fallback;
  onSaved: (message: string) => void;
  onError: (e: unknown) => void;
};

/** The subscription order (`fallback`): its state, the ready subscriptions in the order shown (`shown`: the live order
 *  for "Most room left") and the calls that change it. The Models page shows it as chips (SubChips.tsx), ⇧A as a group. */
export function useSubscriptionOrder({ providers, claudeReady, rev, claudeRoom, initialSubs, initialFallback, onSaved, onError }: OrderArgs) {
  const tr = useT();
  const [subs, setSubs] = useState<string[]>(() => initialSubs ?? []);
  const [fb, setFb] = useState<Fallback>(() => initialFallback ?? { by: "order", order: [] });
  useEffect(() => {
    if (initialSubs) setSubs(initialSubs);
  }, [initialSubs]);
  useEffect(() => {
    if (initialFallback) setFb(initialFallback);
  }, [initialFallback]);
  const load = useCallback(() => {
    api.providersFast().then(
      (r) => {
        if (r.subscriptions) setSubs(r.subscriptions);
        if (r.fallback) setFb(r.fallback);
      },
      () => {},
    );
  }, []);
  useEffect(() => {
    if (!initialSubs) load();
  }, [load, rev, initialSubs]);
  const ready = readySubscriptions(subs, providers, claudeReady);
  const save = (next: Fallback, what: string) => {
    const was = fb;
    const wasSubs = subs;
    setFb(next);
    if (next.order.length)
      setSubs((l) => [
        ...next.order.filter((id) => l.includes(id)),
        ...l.filter((id) => !next.order.includes(id)),
      ]);
    record(
      what,
      () => (
        setFb(was),
        setSubs(wasSubs),
        api.saveSettings({ fallback: was }).then(load)
      ),
    );
    api.saveSettings({ fallback: next }).then(
      () => (onSaved(`${what}.`), load()),
      (e) => (setFb(was), setSubs(wasSubs), onError(e)),
    );
  };
  const pick = (by: Fallback["by"]) =>
    by !== fb.by &&
    save(
      { ...fb, by },
      by === "order" ? tr("Next subscription: your order") : tr("Next subscription: most room left"),
    );
  /** Room left per subscription, for the live order of "Most room left" (the server's rule, suborder.ts). */
  const roomFor = (id: string) => (id === "claude" ? (claudeRoom ?? null) : roomOf(providers.find((p) => p.id === id)?.usage));
  const reorder = (ids: string[]) =>
    ids.join() !== ready.join() &&
    save({ ...fb, order: [...ids, ...subs.filter((x) => !ids.includes(x))] }, tr("Changed the order of your subscriptions"));
  const move = (id: string, delta: number) => reorder(moveInOrder(ready, id, delta));
  const toggle = () => ready.length > 1 && pick(fb.by === "order" ? "room" : "order");
  const auto = fb.by === "room";
  const shown = auto ? byRoom(ready, roomFor) : ready;
  return { fb, auto, ready, shown, pick, reorder, move, toggle, roomFor };
}

/** "Your order" / "Most room left": which subscription Automatic takes next. */
export function OrderChoice({ value, onChange }: { value: Fallback["by"]; onChange: (by: Fallback["by"]) => void }) {
  const tr = useT();
  return (
    <Segmented
      as="span"
      label={tr("Which subscription goes next")}
      value={value}
      onChange={onChange}
      options={(Object.keys(FALLBACK_INFO) as Fallback["by"][]).map((by) => ({ value: by, label: tr(FALLBACK_INFO[by].label), tip: tr(FALLBACK_INFO[by].tip) }))}
    />
  );
}

/** ⇧A (one computer): the subscriptions as a group of rows, each with Move up / Move down. */
export const SubscriptionOrder = forwardRef<OrderHandle, OrderArgs & { /** Its own section label above the box, like the dialog's other sections. */ section?: boolean }>(function SubscriptionOrder(
  { section, ...args },
  ref,
) {
  const tr = useT();
  const { fb, ready, pick, move, toggle } = useSubscriptionOrder(args);
  const providers = args.providers;
  useImperativeHandle(ref, () => ({ toggle }));
  if (ready.length < 2) return null;
  return (
    <>
      {section && <div className="pcards-title">{tr("Your subscriptions")}</div>}
      <div className="mgroup">
        {!section && <div className="mgroup-head">{tr("Your subscriptions")}</div>}
        <div className="mrow">
          <div className="mrow-main mrow-mode">
            <span className="mrow-name muted">{tr("Next one")}</span>
            <span className="mrow-fill" />
            <Segmented
              as="span"
              label={tr("Which subscription goes next")}
              value={fb.by}
              onChange={pick}
              options={(Object.keys(FALLBACK_INFO) as Fallback["by"][]).map((by) => ({ value: by, label: tr(FALLBACK_INFO[by].label), tip: tr(FALLBACK_INFO[by].tip) }))}
            />
          </div>
        </div>
        {ready.map((id, i) => {
          const p = providers.find((x) => x.id === id);
          const name = id === "claude" ? "Claude" : (p?.name ?? id);
          return (
            <div key={id} className="mrow">
              <div className="mrow-main">
                <span className="muted">{i + 1}</span>
                <Logo kind={p ? logoKey(p) : "claude"} size={16} />
                <span className="mrow-name">{name}</span>
                <span className="mrow-fill" />
                <RowMenu
                  label={name}
                  items={[
                    {
                      label: tr("Move up"),
                      icon: "↑",
                      disabled: i === 0,
                      run: () => move(id, -1),
                    },
                    {
                      label: tr("Move down"),
                      icon: "↓",
                      disabled: i === ready.length - 1,
                      run: () => move(id, 1),
                    },
                  ]}
                />
              </div>
            </div>
          );
        })}
        <p className="mgroup-note">
          {fb.by === "room"
            ? tr("Automatic picks among these, and when one runs out the next takes over: the one with the most usage left (your order breaks ties). Pay-per-use providers and local models only run when you pick them.")
            : tr("Automatic picks among these, and when one runs out the next takes over: the first one in this order with room. Pay-per-use providers and local models only run when you pick them.")}
        </p>
      </div>
    </>
  );
});

/** A label of the AI models page's top box with its ⓘ: the explanation shows on hover and is read out by screen readers. */
export function TopLabel({ label, info }: { label: string; info: string }) {
  return (
    <span className="mtop-label">
      {label}
      <span className="mtop-info" data-tip={info} aria-label={info} role="img">
        <I.info />
      </span>
    </span>
  );
}
