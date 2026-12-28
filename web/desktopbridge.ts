// The desktop app's calls (electron/preload.cjs) are window.dreamshiftApp. A desktop app from before the rename offers
// them only as window.taskdeskApp: give them the new name too, so the page reads one name. Old name kept until
// 2027-06-30 (desktop apps update themselves; desktopbridge.test.ts). Imported first by every page entry, before any
// module reads the bridge at load.
type BridgeWindow = { dreamshiftApp?: unknown; taskdeskApp?: unknown };

export function aliasDesktopBridge(w: BridgeWindow | undefined = typeof window === 'undefined' ? undefined : (window as unknown as BridgeWindow)) {
  if (w && w.dreamshiftApp === undefined && w.taskdeskApp !== undefined) w.dreamshiftApp = w.taskdeskApp;
}

aliasDesktopBridge();
