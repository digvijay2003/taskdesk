---
paths:
  - "server/browser.ts"
  - "ios/Taskdesk/DemoLive.swift"
  - "server/cdpmux.ts"
  - "server/realinput.ts"
  - "server/browsernet.ts"
  - "server/browserproxy.ts"
  - "server/browserproxy.test.ts"
  - "server/careful.ts"
  - "server/cfsolve.ts"
  - "server/browsertabs.ts"
  - "server/tabfreeze.ts"
  - "server/tabfreeze.test.ts"
  - "web/tabpick.ts"
  - "server/sitefilter.ts"
  - "server/sensitive.ts"
  - "server/routes/browser.ts"
  - "server/sensitive.test.ts"
  - "server/livevideo.ts"
  - "server/macbrowser.ts"
  - "server/passkey.ts"
  - "server/passkeyrelay.ts"
  - "server/macchannel.ts"
  - "server/passkey.test.ts"
  - "web/Browser.tsx"
  - "server/phonelogin.test.ts"
---

`server/browser.ts` (server mode): the server browser: Chrome per profile over a pipe (`cdpmux.ts` shares one connection between agents, the live view and Taskdesk), the agents' loopback endpoint, the ⇧B live view, importing a login, the Mac tunnel socket. `server/realinput.ts`: agent and live-view clicks as real X11 clicks on the window's screen (SETUP.md, "Real clicks"). `server/browsernet.ts`: where the server browser appears to be (proxy, exits, routes per site, `site-routes.json`); `server/browserproxy.ts`: the local proxy Chrome uses (one fixed `--proxy-server`, the exit picked per host, run by the browser host; a route change applies at once, no Chrome restart; tests with fake upstreams in `server/browserproxy.test.ts`); `server/careful.ts`: careful mode, agents paced like a person on the careful sites (the hook is `pace` in `cdpmux.ts`). `server/cfsolve.ts`: passes Cloudflare's "Just a moment..." check in a short-lived headed Chrome on Xvfb (real X11 click) and copies its Cloudflare cookies back (SETUP.md, "Cloudflare checks"). `server/tabfreeze.ts`: a tab nobody used for 5 minutes (`TASKDESK_TAB_FREEZE_MIN`, 0/off never) is frozen (`Page.setWebLifecycleState`, no CPU; never a visible page, the watched tab, a tab mid-call, loading, playing sound or with a download, also in an iframe); `cdpmux.ts` makes it active before a client's message that needs the page running reaches it (`thaw`, at most `THAW_MS`; an agent's setup on attach, `NO_THAW`, neither waits nor thaws; a tab thawed in the background is shown once more before a client first brings it to the front, `redraw`: one that never painted otherwise made no frames and its screenshot hung; each switch waits until Chrome applied it (the tab's `document.visibilityState` reads `visible`, then `hidden`, in an isolated world of the mux's own, never `Runtime.enable`), at most `REDRAW_STEP_MS` per switch, since a fixed pause was too short on a loaded machine), tests `server/tabfreeze.test.ts` (real Chrome). `server/browsertabs.ts`: open tabs come back after a Chrome restart, and tabs nobody needs close by themselves (a task's tabs when it is archived or deleted; unused ones by what their task does (`TabTaskKind`, `taskKind` in `browser.ts`): 24 h while it works, has an open card or an open approval request, 6 h for a Bot, a running workflow or a reminder, 1 h when it is finished or idle without a card; a tab no task owns after 2 h, an empty one (`blankTab`: blank, Google's start page) after 15 min; over `TASKDESK_BROWSER_MAX_TABS` (default 15, 0/off no cap) the least recently used tabs of no task or of an idle task unused for 10 min (busy and scheduled tasks' never); the watched tab, the tab of a running agent call and the last tab stay (a done task's tab that stays because someone watches it or a call uses it goes to a blank page and loses its task, `tabsToBlank`); a closed tab frees its memory, a blank or frozen one does not). Opening the browser for a task (a card's `browser`, `ui` open_browser, ⇧B) never adds tabs it does not need: `web/tabpick.ts` (`tabForUrl`, shared with the server) shows the task's own tab on that site, else a tab already on the address, else reuses an empty tab, and only then opens one; "+" reuses an empty tab too. `server/sitefilter.ts`: which cookies and storage belong to one site. `server/sensitive.ts`: sensitive sites (production dashboards: Cloudflare, OVH, DigitalOcean, Stripe, Telnyx, Tailscale, Google admin, Resend, plus what an admin adds, e.g. the product's own admin; always on for every profile, no switch in the UI; the list in `<data>/browser/sensitive-sites.json`, `GET`/`POST /api/browser/sensitive` (the list, admins change it)): their cookies and storage are wiped at the end of a turn (`sensitiveAfterTurn` in `runner.ts`), after 30 min without a tab on the site (5-min timer) and once at startup (profiles no Chrome runs, like the old `default`, on disk), never while a tab on the site is open (`wipeSensitive` in `browser.ts`; logs site, profile and reason only; tests `server/sensitive.test.ts`). No extensions in the server browser except Taskdesk's own live video (`livevideo.ts`, loaded over the pipe with `--enable-unsafe-extension-debugging`; agents may not call `Extensions.*`). `server/macbrowser.ts` (Mac): the Taskdesk Chrome profile, "Send login to server", sharing it over SSH, and the Mac's half of passkeys. Passkeys: `server/passkey.ts` (why, the page script, the checks) and `server/passkeyrelay.ts` (every page of the server browser hands a modal passkey request over a CDP binding to the person's Mac, `passkeyOnMac` in `macchannel.ts`; the Mac makes the same call for the same site in its Taskdesk Chrome; never `Runtime.enable` on pages, bot checks see it; tests `server/passkey.test.ts` with a virtual authenticator). UI: `web/Browser.tsx`. The phone apps open the same live view (the phone listener allows the status, a live view ticket and the live view WebSocket for the person's own profile, nothing else of the server browser); sign-ins happen there. The in-app demo of both phone apps ("Try the demo") has a live view of its own with sample pages from pictures (Android `DemoLive.kt`, iPhone `DemoLive.swift` with `ios/Taskdesk/DemoLivePictures`, the same pages); nothing leaves the phone. The old iPhone page "Sign in for the server" and its login import are gone (tests `server/phonelogin.test.ts`).

Send login (⇧B on a Mac, `sendToServer`): to the address set there, else the server the desktop app shows (`sendTarget`, `linkedServer()` + `meshHeaders()` from the route; on the Taskdesk network its proxy). The Chrome extension's address over the Taskdesk network is the desktop app's relay (`bridgeUrlFor`, taskdesk-network-mesh note).

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `browser-host`, `computer-channel`, `website-logins`.

CDP frames are NUL-delimited UTF-8. Decode per stream on both sides of the host connection, including bytes left after the handshake. Tests in `server/cdpmux.test.ts` use in-memory streams.
