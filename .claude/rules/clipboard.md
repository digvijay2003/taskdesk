---
paths:
  - "server/clipboard.ts"
  - "server/clipsend.ts"
  - "server/routes/clipboard.ts"
  - "server/clipboard.test.ts"
  - "web/clipboard.ts"
  - "web/clipboard.test.ts"
  - "web/ClipToast.tsx"
  - "ios/Dreamshift/AgentClipboard.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ClipboardCopy.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/api/Clipboard.kt"
---

Clipboard (TAS-225): the agent tool `clipboard_set {text, note?}` (`clipboardTool` in `server/tools.ts`) puts text into the person's clipboard without computer use, on the device they use right now. `pickTarget` in `server/clipboard.ts` (pure, tested): a window typed or clicked in within 30 s (windows report use with `POST /api/clipboard/here`, at most every 15 s, `web/ClipToast.tsx`), else the phone app while it is open (any request to the phone listener, `notePhoneOpen` in `mobile.ts`; the apps poll only in front), else a window used within 2 min, else a push with a Copy action (`notifyClipboard` in `push.ts`, category `td-clipboard`; the push names the clip's id, never its text).

How each device copies: the desktop app writes at once through `clipboardWrite` (`electron/preload.cjs`, `clipboard:write` in `main.cjs`: Electron's clipboard, the same on Mac, Windows and Linux); a browser shows a one-tap Copy toast (⌥⇧C; browsers write only inside a click or a key); the phone apps take the newest clip at each list poll (`ios/Dreamshift/AgentClipboard.swift` from `Store.refresh`, Android `ClipboardCopy.kt` from `Store.refreshNow`) or the one a notification's Copy names (`open: clipboard`, `clip`). A clip the server sent to one window stays that window's for 10 s (`WINDOW_OWN`) before other devices may offer it; a clip for the open phone that it did not take within 20 s goes out as a push (`clipsend.ts`); a window that opens later offers the newest clip nobody copied (`GET /api/clipboard`), never writes it unasked (`clipAction` in `web/clipboard.ts`).

Limits: text only (no control characters but tab and line breaks), at most 32 KB, never a vault secret Dreamshift holds right now (`heldSecrets` in `sitelogins.ts`, `heldCodes` in `smscode.ts`) or text that looks like a key (`secretIn` of `kit/lib/memstore.mjs`). Clips live in memory only and end after 15 min. One activity row per clip (`act: 'clipboard'`, text masked by `clipRow`/`maskClip`), updated when a device reports the copy. Each person's switch: Settings › Behavior › "Agents may use the clipboard" (`clipboard` in `settings.ts`, on by default; `POST /api/settings/clipboard`, also from the phone listener; the person only, 403 for agents; ⌘K and the settings search index too). Every `/api/clipboard` route is the person's own apps only.

See also: `taskdesk-tools`, `phone-listener-ios-push`, `desktop-app`, `activity-rows`.
