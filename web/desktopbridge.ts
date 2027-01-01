// The desktop app's calls (electron/preload.cjs) are window.dreamshiftApp. A desktop app from before the rename offers
// them only as window.taskdeskApp: give them the new name too, so the page reads one name (desktop apps update
// themselves; desktopbridge.test.ts). Imported first by every page entry, before any module reads the bridge at load.
// COMPAT-UNTIL 2027-07-01: desktop apps from before the rename that offer only window.taskdeskApp
type BridgeWindow = { dreamshiftApp?: unknown; taskdeskApp?: unknown };

export function aliasDesktopBridge(w: BridgeWindow | undefined = typeof window === 'undefined' ? undefined : (window as unknown as BridgeWindow)) {
  if (w && w.dreamshiftApp === undefined && w.taskdeskApp !== undefined) w.dreamshiftApp = w.taskdeskApp;
}

aliasDesktopBridge();
