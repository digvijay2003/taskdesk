// The main window's life: what closing it and starting the app again do. Pure (no Electron), tested in
// lifecycle.test.cjs; main.cjs acts on the answers.
//
// Windows and Linux have no tray icon and no Dock: an app without a window there is an app nobody can reach. The
// dictation overlay (dictation.cjs) is a hidden window that lives as long as the app, so Electron's own "quit when the
// last window closed" never fired: closing the window left Dreamshift running invisibly, and starting it again did nothing
// (#1164). So outside macOS closing the main window quits the app, and a second start always shows a window. The Mac
// keeps its Dock behaviour: the app stays, a click on the Dock icon (activate) or a second start opens the window again.

/**
 * The main window closed. `platform`: process.platform. `quitting`: a quit already runs (then it goes on by itself).
 * Returns 'quit' (end the app) or 'stay'.
 */
function afterMainClosed({ platform, quitting = false }) {
  if (quitting) return 'stay';
  return platform === 'darwin' ? 'stay' : 'quit';
}

/**
 * Every window closed (Electron's window-all-closed, which a hidden helper window can hold back, see above): the same
 * rule as afterMainClosed. `hadMain`: the main window was opened in this run; before that only the Mac's "Install
 * Dreamshift" window can close, and closing it means the person does not want Dreamshift now, so the app quits on the Mac
 * too. Returns 'quit' or 'stay'.
 */
function afterAllClosed({ platform, quitting = false, hadMain = true }) {
  if (quitting) return 'stay';
  if (!hadMain) return 'quit';
  return afterMainClosed({ platform, quitting });
}

/**
 * Dreamshift was started again (second-instance), or the Mac's Dock icon was clicked (activate). `ready`: the app is
 * ready (a window can be made). `hasWindow`: the main window exists. `minimized`: it is minimized. `blocked`: another
 * window stands in for it (the Mac's "Install Dreamshift" window). `quitting`: a quit runs (nothing may open then).
 * Returns 'create' (make the main window), 'restore' (unminimize, show and focus it), 'show' (show and focus it) or
 * 'none'.
 */
function onReopen({ ready = true, hasWindow, minimized = false, blocked = false, quitting = false }) {
  if (quitting) return 'none';
  if (hasWindow) return minimized ? 'restore' : 'show';
  if (blocked || !ready) return 'none';
  return 'create';
}

module.exports = { afterMainClosed, afterAllClosed, onReopen };
