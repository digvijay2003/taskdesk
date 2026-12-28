// The desktop app only loads what the service serves, so a fresh app on an old server still shows the old Dreamshift
// (Mac and iPhone words on Windows, missing buttons). A server that is clearly behind tells the person itself in the
// sidebar (server/serverversion.ts, web/behind.ts); a server older than that check cannot. This module tells those two
// apart from the app's side: GET /api/version answers on every newer server, so a 404 there means an older one.
// Pure parts tested in serverversion.test.cjs; main.cjs asks once after each load and shows it at most once a day.

const fs = require('node:fs');
const { t: L } = require('./i18n.cjs');

const UPDATE_COMMAND = 'sudo /opt/taskdesk-deploy/scripts/update-server.sh';
const DAY = 86_400_000;

/** Whether the service at this address runs on this computer. */
function isLocal(url) {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

/**
 * The answer of GET /api/version → a notice for an older service, else null. `status` is the HTTP status, `body` the
 * parsed JSON (null when it was no JSON). Only a clear sign counts: a 404, or a 200 that is not this route's answer.
 */
function oldServiceNotice(url, status, body) {
  const old = status === 404 || (status === 200 && !(body && typeof body === 'object' && (body.mode === 'server' || body.mode === 'mac')));
  if (!old) return null;
  if (isLocal(url)) {
    return {
      message: L('The Dreamshift service on this computer runs an older version than this app.'),
      detail: L('Its automatic update did not run. Dreamshift › Update Now (⇧U) fetches the newest version.'),
      command: null,
    };
  }
  return {
    message: L('This server runs an older Dreamshift than this app.'),
    detail:
      L('The app shows what the server runs, so new features and texts appear only after the server is updated. Admins: Settings › Maintenance › Server updates › Update now (⇧U). A server without that section updates once with this command as root (it also sets up automatic updates):') +
      '\n\n' +
      UPDATE_COMMAND,
    command: UPDATE_COMMAND,
  };
}

/** Whether to show the notice for this address now (at most once a day per address); remembers it when shown. */
function dueOnce(file, url, now = Date.now()) {
  let seen = {};
  try {
    seen = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
  } catch {}
  if (typeof seen[url] === 'number' && now - seen[url] < DAY) return false;
  seen[url] = now;
  try {
    fs.writeFileSync(file, JSON.stringify(seen));
  } catch {}
  return true;
}

module.exports = { UPDATE_COMMAND, isLocal, oldServiceNotice, dueOnce };
