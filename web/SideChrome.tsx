// The app's fixed chrome as memo components (.claude/rules/desktop-smooth.md, "App chrome"): App draws again for every
// live update of the task list, but these take only plain values and one stable handler object (`useStableHandlers`,
// web/stable.ts), so they draw again only when what they show changes: the brand button, New chat, the Chats/Bots
// switch (with its Needs you count), the folded sections' heads and the window's sidebar/back/forward buttons.
import { createContext, memo, useContext, useMemo } from "react";
import { BrandMark, BrandWordmark } from "./Logo.tsx";
import { BotFace, followBotPointer, stopBotPointer } from "./BotFace.tsx";
import { I } from "./icons.tsx";
import { useT } from "./i18n.ts";
import { ariaKeys } from "./keys.ts";
import { Button, Count, IconButton, Segmented, SidebarRow, Skeleton } from "./ui.tsx";

type Brand = Parameters<typeof BrandMark>[0]["brand"];

/** The sidebar's top: the app's name, a click starts a new chat. */
export const SideBrand = memo(function SideBrand({ brand, onHome }: { brand: Brand; onHome: () => void }) {
  const tr = useT();
  return (
    <Button
      variant="ghost"
      size="sm"
      className="side-brand"
      tip={tr("New chat")}
      onClick={onHome}
      onKeyDown={(e) => { if (e.key === "Enter") e.stopPropagation(); }}
    >
      <BrandMark brand={brand} className={brand === "dreamshift" ? "side-logo side-logo-ds" : "side-logo"} />
      <BrandWordmark brand={brand} />
    </Button>
  );
});

/** The sidebar's + (New chat · C). */
export const SideNewChat = memo(function SideNewChat({ creating, onNew }: { creating: boolean; onNew: () => void }) {
  const tr = useT();
  return (
    <Button
      variant="primary"
      size="sm"
      className={`side-new${creating ? " sel" : ""}`}
      icon={<I.plus />}
      onClick={onNew}
      tip={`${tr("New chat")} · C`}
      aria-label={tr("New chat")}
      data-hint="new"
      aria-keyshortcuts={ariaKeys("C")}
    />
  );
});

// Chats' Needs you count reaches its badge through a context: when only the number changes, the switch itself (Radix
// tabs, about 20 components) keeps still and just the badge draws again.
const NeedsCtx = createContext(0);
const SegmentedMemo = memo(Segmented) as typeof Segmented;
function NeedsBadge() {
  const needs = useContext(NeedsCtx);
  return needs > 0 ? <Count tone="strong">{needs}</Count> : null;
}

/** Chats / Bots above the list; `needs` is the Chats view's Needs you count (0 hides it, also before the list is in). */
export const SideViews = memo(function SideViews({ bots, needs, onMode }: { bots: boolean; needs: number; onMode: (mode: "chats" | "bots") => void }) {
  const tr = useT();
  const options = useMemo(
    () => [
      {
        value: "chats" as const,
        tip: `${tr("Chats")} · G I`,
        label: (
          <>
            <I.message />
            {tr("Chats")}
            <NeedsBadge />
          </>
        ),
      },
      {
        value: "bots" as const,
        tip: `${tr("Bots")} · G B`,
        onPointerEnter: followBotPointer,
        onPointerMove: followBotPointer,
        onPointerLeave: stopBotPointer,
        onPointerCancel: stopBotPointer,
        label: (
          <>
            <BotFace face="g:smile" size={28} mascot rowHover />
            {tr("Bots")}
          </>
        ),
      },
    ],
    [tr],
  );
  return (
    <NeedsCtx.Provider value={needs}>
      <SegmentedMemo tabs as="nav" label={tr("Views")} value={bots ? "bots" : "chats"} onChange={onMode} options={options} />
    </NeedsCtx.Provider>
  );
});

/** The window's top-left buttons: sidebar, back, forward. */
export const FrameNav = memo(function FrameNav({ sideOff, canBack, canForward, onSide, onBack, onForward }: { sideOff: boolean; canBack: boolean; canForward: boolean; onSide: () => void; onBack: () => void; onForward: () => void }) {
  const tr = useT();
  return (
    <div className="frame-nav">
      <IconButton label={sideOff ? tr("Show sidebar") : tr("Hide sidebar")} tip={sideOff ? tr("Show sidebar · ⌘B") : tr("Hide sidebar · ⌘B")} onClick={onSide}>
        <I.sidebar />
      </IconButton>
      <IconButton label={tr("Back")} tip={tr("Back · ⌘[")} disabled={!canBack} onClick={onBack}>
        <I.back />
      </IconButton>
      <IconButton label={tr("Forward")} tip={tr("Forward · ⌘]")} disabled={!canForward} onClick={onForward}>
        <I.forward />
      </IconButton>
    </div>
  );
});

/** A folded section's head at the sidebar's bottom (Later, Scheduled, Archived, …): its name, key and count. `n` null
 *  shows no number; `loading` the shimmer while the archive's count is still read. */
export const DrawerHead = memo(function DrawerHead({ id, label, keys, open, n, loading, onToggle }: { id: string; label: string; keys?: string; open: boolean; n: number | null; loading: boolean; onToggle: (id: string) => void }) {
  const tr = useT();
  return (
    <SidebarRow
      size="sm"
      open={open}
      onClick={() => onToggle(id)}
      tip={keys ? `${tr(label)} · ${keys}` : tr(label)}
      kbd={keys}
      trailing={loading ? <Skeleton className="sk-archive-count" /> : n !== null && <span className="side-drawer-n">{n}</span>}
    >
      {tr(label)}
    </SidebarRow>
  );
});
