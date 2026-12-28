// When the welcome tour's permissions screen opens Cua Driver's permission flow by itself:
// once the person started the Cua Driver install on that screen (its Install button), the install's end opens the
// same thing Allow… does (askPermission('cua') in web/AllowMac.tsx: the exact Privacy pane with the desktop app's
// drag helper, native/allowpanel.swift, rules in electron/allowpanel.cjs), so nobody has to press Allow by hand.
// Allow… stays as the fallback when that window was closed or failed.
//
// Mac only, on purpose: Cua Driver's two switches (Accessibility, Screen Recording) are macOS permissions; Windows and
// Linux have nothing to allow, and the phone apps never show this screen (no Cua Driver on a phone).
//
// The rule, pure for web/cuaautoallow.test.ts:
//   - armed only by an install the person started on this screen in this window (never by an app start, a new window
//     or a Cua Driver that was already there); a reload of the page while it installs keeps it (below);
//   - waits while anything is still busy (the click being handled, the install running, Cua Driver not seen yet);
//   - opens once: every verdict other than `wait` ends the arming, so it never loops;
//   - never opens when both switches are already on (macOS keeps them for Cua AI's signed app across reinstalls);
//   - a failed install disarms (Retry starts a new install, which arms again).

export type AutoAllowInput = {
  /** An install started on this screen and not yet answered by an open or a disarm. */
  armed: boolean;
  /** Cua Driver as last read; null while unknown. */
  cua: { installed: boolean; accessibility: boolean; screenRecording: boolean } | null;
  /** The install's state from /api/install (or the Mac app on a server). */
  installState?: 'waiting' | 'running' | 'done' | 'present' | 'failed' | 'missing' | null | string;
  /** A click on the row is still being handled. */
  pending: boolean;
};

/** `open`: open the permission flow now (and disarm); `disarm`: nothing to open, stop watching; `wait`: not yet. */
export type AutoAllowVerdict = 'open' | 'disarm' | 'wait';

export function autoAllow({ armed, cua, installState, pending }: AutoAllowInput): AutoAllowVerdict {
  if (!armed) return 'wait';
  if (installState === 'failed') return 'disarm';
  if (pending || installState === 'waiting' || installState === 'running' || !cua || !cua.installed) return 'wait';
  return cua.accessibility && cua.screenRecording ? 'disarm' : 'open';
}

// Where the arming lives: the window's sessionStorage, not the page's module state. On a Mac whose desktop app is
// joined to a server the page is the server's, and a new build there reloads it at the first 15 s without input
// (App.tsx); the minute of waiting for the install is the first such moment of the tour, so a module flag died with
// that reload and the install ended without the flow (F9). sessionStorage outlives a reload or a new load of the page
// in the same window, never a new window or an app start, so those still never open anything by themselves.
// ARM_TTL_MS: an install takes about a minute (it gives up after 10); an older arming is not acted on.

/** The part of Storage the arming uses (sessionStorage in the app). */
export type ArmStore = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
export const ARM_KEY = 'cua-auto-allow';
export const ARM_TTL_MS = 30 * 60_000;

/** The person's Install started an install on this screen (at `now`). */
export function armAutoAllow(store: ArmStore | null, now = Date.now()): void {
  try {
    store?.setItem(ARM_KEY, String(now));
  } catch {
    // storage blocked: no automatic flow, Allow… stays
  }
}

/** The flow opened, nothing is left to open, or the install failed: stop watching. */
export function disarmAutoAllow(store: ArmStore | null): void {
  try {
    store?.removeItem(ARM_KEY);
  } catch {
    // storage blocked: nothing was armed
  }
}

/** An install started on this screen in this window, not yet answered by an open or a disarm, and not too old. */
export function isAutoAllowArmed(store: ArmStore | null, now = Date.now()): boolean {
  let at = 0;
  try {
    at = Number(store?.getItem(ARM_KEY)) || 0;
  } catch {
    return false;
  }
  return at > 0 && now >= at && now - at < ARM_TTL_MS;
}
