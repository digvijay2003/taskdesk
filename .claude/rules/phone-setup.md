---
paths:
  - "electron/phonesetup.cjs"
  - "electron/phoneloader.js"
  - "electron/phonesetup.test.cjs"
  - "scripts/phonesetup-bundle.mjs"
  - "scripts/phonesetup-bundle.test.mjs"
  - "ios/Taskdesk/phonesetup.bundle.js"
  - "android/app/src/main/assets/phonesetup.bundle.js"
  - "ios/Taskdesk/CreateServer*.swift"
  - "ios/Taskdesk/Onboarding*.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/setup/**"
  - "server/ghdevice.ts"
  - "server/ghdevice.test.ts"
  - "docs/phone-setup.md"
---

The phone as a full setup device (TAS-291, docs/phone-setup.md): a fresh iPhone or Android app asks "Do you already have a Taskdesk server?" like the desktop app's `web/TourWhere.tsx` (No, set one up for me, preselected; Yes, I have a code; Taskdesk Cloud soon; Try the demo below). No runs the desktop app's own Create my server and setup watcher unchanged in a hidden web view: `electron/phonesetup.cjs` wires `createflow.cjs`, `cloudcreate.cjs`, `setupwatch.cjs` and `setupclaim.cjs` to the app (`request` for every network call, https only; `persist` for the pending record, the setup and the created list, kept in the Keychain or Android's encrypted storage; never the provider token, which lives only in the web view's memory after the `token` action), `electron/phoneloader.js` is the web view's `require` with the little of Node they use (Buffer base64/hex, `crypto.randomBytes`, `process.env`) and the message bridge (iOS `webkit.messageHandlers.taskdesk`, Android `TaskdeskAndroid.post`, back through `TaskdeskPhone.receive`). `scripts/phonesetup-bundle.mjs --write` makes the one file both apps load (`ios/Taskdesk/phonesetup.bundle.js`, `android/app/src/main/assets/phonesetup.bundle.js`); `scripts/phonesetup-bundle.test.mjs` fails when a copy is out of date, so a change to these electron files reaches the phones (and TestFlight) in the same PR. A web view has no UDP: 3478/udp is not checked from the phone (`stun` counts as open), 443/tcp is. Tests `electron/phonesetup.test.cjs` (the loader in a vm with a fake Hetzner and a fake relay: token only in the provider's Authorization header, the records without it, the setup token in the user data, the join code handed over).

Every Taskdesk code pairs a phone now: a computer's join code (no `token`; a new server's setup code, Add a computer) makes the phone join the network with target :80 (the web UI, where the network names the person), ask `POST /api/mobile/token` (`phoneTokenReply` in `server/mobile.ts`: the person only, never an agent or a task's call; `{token, target}`; 409 without the Taskdesk network) and then use the phone listener on `target`; the node's state folder is per control host, so it keeps its keys. Tests in `server/mobilepair.test.ts`.

After the join the phone runs the server's welcome tour (`/api/onboarding`, screens hello, use, model, github, intro; computer use stays on the computer), the model step through the existing account add flow, GitHub by device code (`POST /api/github/login`, then `GET /api/github/login/<id>`: `githubDeviceOf` in `server/ghdevice.ts` reads the one-time code from the sign-in's terminal, only github.com's device page as the address; only the person whose terminal it is, `canAttachTerminal`), and finishing starts the setup session. Its chat has the checklist as a sheet; items with `phone` (`server/setupitems.ts`: desktop, import, chrome, cua, mac, awake) say why only a computer can do them and show a computer join code (`POST /api/mesh/join`). The phone listener allows these calls (`allowed` in `server/mobile.ts`, tested in `server/mobilepair.test.ts`).

Texts (TAS-303): both apps use the same English for Create my server, the tour and the checklist (change `ios/Taskdesk/CreateServer*.swift`, `Onboarding*.swift` and `android/…/setup/` together), and the English the engine and the server send (provider and size notes, token help, setup steps and phases, firewall fixes, checklist titles, `about` and `phone`) goes through `tr()` on both, its German in `i18n-de-setup.json` / `de-setup.json` (the web's German where the web has the same English). Create my server's busy and error texts (and a Hostinger VPS's size line) never carry a name inside the English: `createflow.cjs` sends `busy`/`error` as the filled English (the desktop page and older apps show it) plus `busyKey`/`busyVars` and `errorKey`/`errorVars` (a key with {placeholders}; `spec` likewise `specKey`/`specVars`), and the provider errors of `cloudcreate.cjs` carry `key`/`vars` (`ProviderError`, `fill`; each `plainError` variant a whole sentence, never pieces). Both apps show them with `tr(key, vars)` (iOS `busyShown`/`errorShown`/`specShown` in `CreateServer.swift`, Android `PhoneSetupRules.engineKey`, tested in `PhoneSetupTest`). A new engine or checklist text needs its German there too: `web/i18n-phone.test.ts` sees literal keys and, through `engineKeys()` in `scripts/i18n-phone-scan.mjs`, every engine busy and error key.

See also: `create-server`, `setup-without-ssh`, `first-start-tour`, `setup-checklist`, `phone-listener-ios-push`, `android-app`.
