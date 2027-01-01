---
paths:
  - "web/interface.actions.json"
  - "web/interfaceactions.test.ts"
  - "web/App.tsx"
  - "web/Chat.tsx"
  - "web/Dock.tsx"
  - "web/Stack.tsx"
  - "web/SessionMenu.tsx"
  - "web/TaskPages.tsx"
  - "web/NewSession.tsx"
  - "web/Panel.tsx"
  - "web/Issues.tsx"
  - "web/Todos.tsx"
  - "web/Bots.tsx"
  - "web/HireBot.tsx"
  - "web/WorkList.tsx"
  - "web/Artifacts.tsx"
  - "web/Artifact.tsx"
  - "web/Browser.tsx"
  - "web/InboxPage.tsx"
  - "web/Mac.tsx"
  - "ios/Dreamshift/**"
  - "android/app/src/main/java/dev/taskdesk/mobile/**"
  - "server/mobile.ts"
---

One interface for every app: whatever a person can do in the web and desktop app (the chat list and its views, a row's menu, an open chat with its header, messages and composer, every kind of card, to-dos and issues, the Inbox, Bots, previews, the server browser, New task, the toast), they can do on the iPhone and on Android too, and the other way round. The same rule as the Settings (`.claude/rules/settings-parity.md`) for everything outside Settings. A phone does it its own way (a long press instead of a right click, a sheet instead of a dialog, a swipe instead of a key), but the action is there.

- **The source is `web/interface.actions.json`.** Every action of the main interface is one entry, grouped by `area`, also the ones every app has: it is the list of what the interface can do. `on` names the apps that have it; one not on all three says why in `why`.
- **`find`** is a regular expression for the code that does it (an API path or action name, else a distinctive label), one for every app or one per app (`{"web": …, "ios": …, "android": …, "*": …}`). `web/interfaceactions.test.ts` reads the code of all three apps (web/, ios/Dreamshift, android/app/src/main) and checks each `find` matches on exactly the apps in `on`, so building a missing piece fails until `on` follows, and removing one too. An entry that cannot be found in code says why in `unchecked`.
- **`route`** (`"POST /api/tasks/x/rename"`) is the call behind it: when a phone has it, the phone listener must allow it (`allowed` and `TASK_ACTIONS` in `server/mobile.ts`; approvals go through its `vaultRoute`). An action the phones cannot call yet needs its route there in the same PR.
- **`why: "later"`** is parity debt: it belongs on that app and is still to be built. Any other `why` is an exception with the reason the app cannot have it (a key on a keyboard, Face ID, a window of the computer). Only Janik approves an exception (`approved: true`; `false` waits for his decision, as a card of a decision stack): never add one, or set `approved`, on your own.
- **Every interface change (add, rename, remove an action) changes the file and all three apps in the same PR**, unless Janik individually approved the exact difference in `design/parity-exceptions.json`. Existing `later` entries are bugs. See `platform-parity.md`.
- **Each phone keeps its list** of the ids it has: `ios/Dreamshift/InterfaceActions.swift` (checked by `ios/DreamshiftTests/InterfaceActionsTests.swift`) and `android/app/src/main/java/dev/taskdesk/mobile/InterfaceActions.kt` (checked by `android/app/src/test/java/dev/taskdesk/mobile/InterfaceActionsTest.kt`), each against the same file: building one on a phone means adding its id there and `on` in the file.
- **Runtime hiding is allowed, moving or renaming is not.** An app may leave an action out where it does not apply (a shared server, admins only, a feature switch, a Bot, the demo), but the place and the words are the same on every app.
- Settings stay in `web/settings.cases.json` and `web/settings.actions.json`; this file holds everything else.
