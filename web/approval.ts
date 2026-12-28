// Approval cards (server/approval.ts): a passkey OK on a page of another site. The passkey belongs to that page's
// origin, so the page opens in a window of its own on this device: in the desktop app a small Chrome app window when
// Chrome is there, else the default browser (electron/approval.cjs), in a browser a popup. When the card is answered (Dreamshift saw the approval, or the person
// tapped Approved), the window closes again.
import { useEffect, useState } from "react";
import type { ChatEvent } from "./api.ts";
import { uiLocale, whenAt } from "./i18n.ts";

type Approval = { url: string; label?: string; check?: string; done?: number; expires?: number; expired?: number };
type DesktopApp = { openApproval?: (url: string) => Promise<boolean>; closeApproval?: (url: string) => Promise<boolean> };

const desktop = () => (window as Window & { dreamshiftApp?: DesktopApp }).dreamshiftApp;
const popups = new Map<string, Window | null>();

export const approvalOf = (ev: ChatEvent): Approval | undefined => (ev.kind === "ask" ? (ev as { approval?: Approval }).approval : undefined);

/** Whether the site's request ended: Dreamshift saw it (`expired`), or its time passed before the server's next round. */
export const approvalGone = (a: Approval, now: number) => !a.done && (!!a.expired || (!!a.expires && a.expires <= now));

/** Whether `ms` falls on the same local calendar day as `now`. */
export const isSameDay = (ms: number, now = Date.now()) => new Date(ms).toDateString() === new Date(now).toDateString();

/** A time on this device: "09:00" today, else with its day ("tomorrow 9:00", "Wed 14:00", "Mon, 21 Dec, 09:00"). A request
 *  may stay valid for up to a week (server/approval.ts), and an old card's request ran out days ago: "valid until 09:00"
 *  for tomorrow morning read as already over. */
export const clock = (ms: number, now = Date.now()) =>
  isSameDay(ms, now) ? new Date(ms).toLocaleTimeString(uiLocale() ?? [], { hour: "2-digit", minute: "2-digit" }) : whenAt(ms, now);

/** Draws the card again every minute while `on`, so a request that runs out shows as expired without a server round. */
export function useMinuteTick(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, [on]);
}

/** The popup's place: right half of the screen, at the top, like a browser's sign-in window. */
export function popupFeatures(screen: { availLeft?: number; availTop?: number; availWidth: number; availHeight: number }): string {
  const w = 460;
  const h = Math.min(720, screen.availHeight);
  const left = (screen.availLeft ?? 0) + Math.max(0, screen.availWidth - w - 40);
  const top = (screen.availTop ?? 0) + 60;
  return `popup=yes,width=${w},height=${h},left=${left},top=${top}`;
}

/** Opens the approval page on this device. */
export function openApproval(url: string) {
  const app = desktop();
  if (app?.openApproval) {
    popups.set(url, null);
    void app.openApproval(url);
    return;
  }
  // A popup keeps Dreamshift open behind it; a blocked popup falls back to a tab.
  const w = window.open(url, "taskdesk-approval", popupFeatures(window.screen as Screen & { availLeft?: number; availTop?: number })) ?? window.open(url, "_blank");
  popups.set(url, w);
}

/** Closes the windows this device opened for approval cards that are no longer open. */
export function closeAnswered(events: ChatEvent[]) {
  if (!popups.size) return;
  for (const ev of events) {
    const a = approvalOf(ev);
    if (!a || ev.kind !== "ask" || !(ev.answered || ev.closed || a.expired) || !popups.has(a.url)) continue;
    const w = popups.get(a.url);
    popups.delete(a.url);
    if (w && !w.closed) w.close();
    else if (w === null) void desktop()?.closeApproval?.(a.url);
  }
}
