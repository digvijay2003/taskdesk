// The app's deep links under both names: Taskdesk is being renamed to Dreamshift, so every app opens dreamshift://
// links as well as taskdesk:// ones. A dreamshift:// link is the same link as its taskdesk:// form: `canonicalLink`
// turns it into that form where a link comes in (netlinks.ts routeLink, joinpaste.ts, localbrowser.ts), so the rest
// keeps reading taskdesk://. taskdesk:// is accepted forever. The same rule on the desktop app (electron/deeplink.cjs),
// the iPhone (DeepLink.swift) and Android (DeepLink.kt), with the shared cases web/deeplink.cases.json.

/** Every scheme the apps open. */
export const SCHEMES = ["taskdesk", "dreamshift"] as const;
/**
 * The scheme of the links Dreamshift makes (shareLink, the server's invite and share links): still taskdesk, since apps
 * from before know only that. Switch to dreamshift once every app in use opens it.
 */
export const LINK_SCHEME = "taskdesk";

/** `dreamshift://…` as `taskdesk://…` (the scheme in any case, spaces before it kept); anything else as it is. */
export const canonicalLink = (text: string): string => String(text ?? "").replace(/^(\s*)dreamshift:\/\//i, "$1taskdesk://");
