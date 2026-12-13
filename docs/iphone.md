# The iPhone and iPad app: build it with your own Apple team

Get the app from the [App Store](https://apps.apple.com/app/id6838464799) (Taskdesk: AI Agents), or try the newest builds in the [beta on TestFlight](https://testflight.apple.com/join/5MjGPRa6). Its first
screen has Try the demo (sample tasks, nothing leaves the phone) next to the pairing. Paired with your own Taskdesk, it
gets push notifications through the Taskdesk push relay. They are end-to-end encrypted: the relay and Apple only see
"A task needs you", and the app decrypts the real text on the phone ([push-relay/README.md](../push-relay/README.md);
`TASKDESK_PUSH_RELAY=off` turns it off). The app itself reaches only the Taskdesk you pair it with, over Tailscale or the Taskdesk network ([mesh.md](mesh.md)).
The rest of this page is for building the app yourself on a Mac with Xcode and your own Apple ID. A build of your own
uses your own push key and never the relay.

Maintainers: how the TestFlight and App Store builds are made and released, and the app's security review, are in
[maintainers/iphone.md](maintainers/iphone.md).

What you get: the task lists, the chat with question and done cards, replies (typed or dictated), new tasks, and the
approvals (website logins, payments, jobs on your computer) with Face ID. With a paid Apple developer team, push notifications too.

## What you need

| | Free Apple ID | Paid Apple developer team (99 USD / year) |
| --- | --- | --- |
| The app on your iPhone and iPad | yes, runs 7 days, then build again | yes, a year per build |
| Push notifications | no: open the app to see what needs you | yes, with an APNs key (below) |
| Install without the cable later | same Wi-Fi as the Mac | same Wi-Fi, or over the air from your server |

- A Mac with Xcode and its iOS platform: `xcodebuild -downloadPlatform iOS`, and `brew install xcodegen`.
- Your Apple ID in Xcode › Settings › Accounts (a free one works).
- On the iPhone: Developer Mode on (Settings › Privacy & Security › Developer Mode; it shows after the first cable
  connection with Xcode).
- Tailscale on the iPhone and where Taskdesk runs, in the same tailnet, or the Taskdesk network ([mesh.md](mesh.md)) instead.
  The app works only over one of these two; there is no other way in.
- This repository on the Mac (`~/Source/taskdesk`), with `pnpm install` done.

## Build and install

1. Connect the iPhone by cable and unlock it.
2. In the repository:

   ```bash
   TASKDESK_BUNDLE_ID=com.yourname.taskdesk pnpm mobile:install
   ```

   Pick any bundle id of your own (reverse domain, e.g. `com.yourname.taskdesk`); the default one belongs to another
   team, so Xcode would refuse it. The script finds your team from the "Apple Development" certificate Xcode made
   (`TASKDESK_TEAM=<team id>` picks another one), builds, installs on every paired iPhone and iPad it finds, and pairs
   the app with the Taskdesk on this Mac.
3. The first start asks for notifications (allow them if your build has push) and may ask to find devices on the local
   network (allow it: a direct path to Taskdesk can need it).

Put the settings into `~/.taskdesk/mobile.env` once, so later runs need no variables:

```bash
TASKDESK_BUNDLE_ID=com.yourname.taskdesk
TASKDESK_PAIR=skip
```

To update the app: `git pull`, then `pnpm mobile:install` again. The pairing stays. Without the cable it installs
when the iPhone is unlocked and on the same Wi-Fi as the Mac.

## Pair it with your Taskdesk

- **Taskdesk on this Mac:** the install pairs it (`TASKDESK_PAIR=local`, the default). Again later: `pnpm mobile:pair`
  shows a QR code; the app's first screen scans it with the camera (or the iPhone's Camera app opens the link).
- **Taskdesk on a server:** install with `TASKDESK_PAIR=skip`, then open the web UI, press `⇧I` (or ⌘K → "Connect phone",
  Settings › Phone app) and scan the QR code on the app's first screen, or tap "Open in the app" in Safari on the iPhone. "Enter the
  details instead" there takes address, port and token (or the pasted link) by hand.
  On a server with the Taskdesk network, `⇧I` shows the phone invite link instead (the same as Settings › Places ›
  Taskdesk network › Add a phone): one scan joins the network and pairs, no Tailscale on the iPhone. When the server
  runs Tailscale too, "Use Tailscale instead" there shows the Tailscale code.

The QR code holds your token: whoever has it controls your Taskdesk. Never share it or put it in a chat.

## Push

The TestFlight app needs nothing here: it gets its notifications through the push relay (above). For a build of your
own, push notifications need two things: a build signed by a **paid** team, and that team's **APNs key** on the
Taskdesk side. Apple only takes a notification for an app from the key of the team that signed it, so each person or team who
builds the app uses their own key.

1. Build with your paid team: `pnpm mobile:install` tries a build with push first (`TASKDESK_PUSH=auto`, the
   default) and says at the end whether push is in it. A free Apple ID cannot sign push; the script then builds
   without it by itself. `TASKDESK_PUSH=off` skips the try.
2. At developer.apple.com › Certificates, Identifiers & Profiles › Keys, make a key with "Apple Push Notifications
   service (APNs)" and download the `.p8` file (you can download it only once). Note its Key ID and your Team ID.
3. Give it to Taskdesk:
   - **Server:** `sudo ./scripts/push-key.sh` (asks for the Key ID, the Team ID and the key text, then restarts
     Taskdesk). Add `TASKDESK_APNS_TOPIC=com.yourname.taskdesk` (your bundle id) to `/etc/taskdesk/env`.
   - **Mac:** `TASKDESK_APNS_KEY_FILE=/path/to/AuthKey_XXXXXXXXXX.p8`, `TASKDESK_APNS_KEY_ID`, `TASKDESK_APNS_TEAM_ID`
     and `TASKDESK_APNS_TOPIC` in the service's environment (SETUP.md, "Push notifications").
4. In the app: Settings › Notifications › Send a test notification.

Without push the app still works fully: Settings › Notifications says why there is none ("Not in this build", or
"Taskdesk cannot reach this phone"), and every question, approval and done card waits in the app until you open it.
The web UI and the Mac app can notify you too (⌘K → "Browser notifications: on").

## Optional parts

- **Connectors that ask you** (Settings › Protected › Connectors that ask you): approve each task's use of a connector
  at the level "Asks you" with Face ID. They are added in Taskdesk › Connectors; every sign-in stays on the server. A
  Google or Microsoft account added on the iPhone earlier keeps working until 2027-06-30 and asks to be signed in
  again on the server.
- **Website logins from 1Password** with Face ID approvals: docs/logins.md.
- **SMS codes** an agent may fill: a Shortcuts automation on the iPhone, docs/logins.md "SMS codes".
- **Share to Taskdesk:** the share sheet of any app (Safari, Photos, Files, Mail) has Taskdesk; it opens "Share to…",
  like WhatsApp's chat picker: New task right on top, then the task list itself, so any session can take it: the same
  views (Active with the Bots, Later, Archive, Flows), Mine or Everyone on a shared server, and a search. New task opens
  with the shared text, links and files attached; a session opens its chat with the files attached and the text in the
  reply box, so you write your message there (an archived or reminded task comes back when you send). The Android app's
  share target does the same (the search rule is `web/sharetargets.ts`). The share extension
  (`ios/TaskdeskShare`) hands them to the app through an App Group (`group.<bundle id>`, `ios/Taskdesk/ShareInbox.swift`),
  which the signed builds (TestFlight, `pnpm mobile:install` with push) register by themselves; a build without
  entitlements has no share target.

## When something goes wrong

- **"No Apple Development certificate":** sign in with your Apple ID in Xcode › Settings › Accounts, then run again.
- **"No paired iPhone or iPad found":** unlock it and connect the cable; the first time, trust the Mac on the iPhone and
  open Xcode › Window › Devices once.
- **The app says "Offline":** on Tailscale, it is off on the iPhone or on the Taskdesk machine, or they are in
  different tailnets. On the Taskdesk network: the server's relay (443/tcp) is not reachable from the phone's network,
  or the phone was removed in Settings › Places › Taskdesk network; connect again with a new phone code (⇧I on the server).
- **The app stopped opening after a week:** a free Apple ID signs for 7 days. Run `pnpm mobile:install` again.
- **Two Taskdesk apps on the iPhone:** you installed under two bundle ids. Keep one `TASKDESK_BUNDLE_ID` and delete
  the other app.
