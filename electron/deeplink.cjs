// The app's deep links under both names: Taskdesk is being renamed to Dreamshift, so the app opens dreamshift:// links
// as well as taskdesk:// ones (registered for both: main.cjs, scripts/desktop-mac.mjs, linux.cjs; the phone apps do the
// same). A dreamshift:// link is the same link as its taskdesk:// form: `canonicalLink` turns it into that form where a
// link comes in, so every handler keeps reading taskdesk://. taskdesk:// is accepted forever (invite links, QR codes and
// old messages have it). Cases shared with the web and the phone apps: web/deeplink.cases.json.
'use strict';

/** Every scheme the app is registered for and opens. */
const SCHEMES = ['taskdesk', 'dreamshift'];
/**
 * The scheme of the links Dreamshift makes (server/mesh.ts, meshshare.ts, logins.ts, setupclaim.cjs …): still taskdesk,
 * since apps from before this one know only that. Switch to dreamshift once every app in use opens it.
 */
// COMPAT-UNTIL 2027-07-05: older apps that only open taskdesk:// links
const LINK_SCHEME = 'taskdesk';

/** `dreamshift://…` as `taskdesk://…` (the scheme in any case, spaces before it kept); anything else as it is. */
function canonicalLink(text) {
  return String(text ?? '').replace(/^(\s*)dreamshift:\/\//i, '$1taskdesk://');
}

/** Whether a string is one of the app's deep links (either name). */
const isAppLink = (text) => /^(?:taskdesk|dreamshift):\/\//i.test(String(text ?? ''));

module.exports = { LINK_SCHEME, SCHEMES, canonicalLink, isAppLink };
