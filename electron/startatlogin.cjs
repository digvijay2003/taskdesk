// Settings › App › Start at sign-in (#5582): the person's own switch for what each desktop app sets up by itself.
// The Mac app from /Applications adds its login item in the welcome tour (`app:start-at-login` in main.cjs), the
// installed Windows app writes its Run entry at every start (updater.cjs `startupItem`) and the Linux packages write
// the XDG autostart entry (linux.cjs `integrate`). Each start keeps an entry the person turned off, so the switch
// turns it off the way the system does itself and nothing turns it on again behind their back:
//   - Mac: the login item (app.setLoginItemSettings openAtLogin), only for the app in /Applications;
//   - Windows: the Run entry stays and is marked off (`enabled: false`, Explorer\StartupApproved\Run), like Task
//     Manager › Startup apps; `startupItem` keeps that mark;
//   - Linux: the autostart entry gets Hidden=true (linux.cjs `setAutostart`), which `integrate` keeps.
// A copy that cannot start at sign-in (a dev run, a Mac app outside /Applications, the Linux zip) has no switch:
// `available` is false and the page shows no row. Tested in startatlogin.test.cjs.
'use strict';

const fs = require('node:fs');
const linux = require('./linux.cjs');
const updater = require('./updater.cjs');

const NONE = Object.freeze({ available: false, get: () => false, set: () => false });

/**
 * The switch for this install: { available, get(), set(on) }; `set` answers what is true afterwards.
 * `app`: Electron's app (getLoginItemSettings, setLoginItemSettings). `linuxKind`: linux.installKind().
 */
function startAtLogin({ app, platform = process.platform, packaged = app.isPackaged, execPath = process.execPath, linuxKind = null, env = process.env, home, viaSquirrel = () => fs.existsSync(updater.updateExe(execPath)) }) {
  if (!packaged) return NONE;
  if (platform === 'darwin') {
    if (!String(execPath).includes('/Applications/')) return NONE;
    const get = () => !!app.getLoginItemSettings().openAtLogin;
    return {
      available: true,
      get,
      set: (on) => {
        app.setLoginItemSettings({ openAtLogin: !!on });
        return get();
      },
    };
  }
  if (platform === 'win32') {
    const squirrel = viaSquirrel();
    const item = squirrel ? updater.loginItem(true, execPath) : { openAtLogin: true };
    const query = squirrel ? { path: item.path, args: item.args } : {};
    const get = () => !!app.getLoginItemSettings(query).executableWillLaunchAtLogin;
    return {
      available: true,
      get,
      set: (on) => {
        app.setLoginItemSettings({ ...item, enabled: !!on });
        return get();
      },
    };
  }
  if (platform === 'linux') {
    if (!linuxKind || linuxKind === 'portable') return NONE;
    const where = home ? { env, home } : { env };
    return { available: true, get: () => linux.autostartOn(where), set: (on) => linux.setAutostart({ kind: linuxKind, on: !!on, ...where }) };
  }
  return NONE;
}

module.exports = { startAtLogin };
