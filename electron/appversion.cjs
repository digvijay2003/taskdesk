// The version the desktop app shows a person (About, Settings), docs/RELEASING.md "Version names": the Dreamshift
// version of package.json, the same on the server, the desktop app, the iPhone and Android, and the build that counts
// up: "0.3.3 (build 195)". scripts/build-desktop.mjs writes both into the app's package.json (`taskdesk`).
// app.getVersion() stays the technical version the updaters compare (desktop-v<major.minor>.<run>, always higher than
// the build before on Squirrel.Mac, Squirrel.Windows, the AppImage, apt and dnf); it is never what a person reads,
// except where the system shows the package's own number (Finder's Get Info, Windows' installed apps, apt, dnf).
const fs = require('node:fs');
const path = require('node:path');

/**
 * { version, build, technical, label } from the app's package.json (`pkg`) and app.getVersion() (`technical`). A build
 * without the `taskdesk` entry (`pnpm app`, an older build) shows its technical version alone. Pure.
 */
function shownVersion(pkg, technical) {
  const t = pkg && typeof pkg.taskdesk === 'object' ? pkg.taskdesk : null;
  const version = t && /^\d+\.\d+\.\d+$/.test(String(t.version)) ? String(t.version) : String(technical);
  const build = t && Number.isInteger(t.build) && t.build >= 0 ? t.build : null;
  return { version, build, technical: String(technical), label: build === null ? version : `${version} (build ${build})` };
}

/** The same for the running app (Electron's `app`). */
function readShown(app) {
  let pkg = null;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
  } catch {}
  return shownVersion(pkg, app.getVersion());
}

/**
 * app.setAboutPanelOptions for it: the macOS panel reads "Version 0.3.3 (build 195)", Linux and Windows the same two,
 * and "Formerly Taskdesk" below (the app was renamed to Dreamshift; its files and folders keep the old name).
 */
function aboutOptions(shown) {
  return { applicationName: 'Dreamshift', applicationVersion: shown.version, ...(shown.build !== null ? { version: `build ${shown.build}` } : {}), copyright: 'Formerly Taskdesk' };
}

/**
 * The About dialog every platform shows (dialog.showMessageBox, main.cjs showAbout): Electron's own panel takes the
 * bundle's icon on the Mac (iconPath is Linux and Windows only, #5198) and app.name, which stays "Taskdesk", as the
 * Windows title (#5203). `name` is the active brand's (brand.cjs brandTitle), `title` the menu item's own label.
 */
function aboutDialog(shown, name, title) {
  const version = `Version ${shown.version}${shown.build !== null ? ` (build ${shown.build})` : ''}`;
  return { type: 'none', title, message: name, detail: name === 'Dreamshift' ? `${version}\nFormerly Taskdesk` : version };
}

/**
 * The window About belongs to. On the Mac a message box with a parent is a sheet that holds the whole window until it
 * closes, so About opens as a window of its own there (no parent, #5211); on Windows and Linux it sits on the visible
 * main window.
 */
function aboutParent(platform, win) {
  return platform !== 'darwin' && win && !win.isDestroyed() && win.isVisible() ? win : null;
}

module.exports = { shownVersion, readShown, aboutOptions, aboutDialog, aboutParent };
