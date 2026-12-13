# Setting Taskdesk up from the phone

The phone app (iPhone and Android) sets Taskdesk up as fully as the desktop app does (issue TAS-291): a fresh app can
create a server, follow its install, join it, run the welcome tour and the setup session with its checklist. The phone
is only a companion where a computer is really needed, and it says so: computer use (Cua Driver), the import from a
computer, Chrome for agents, keeping a computer awake and the desktop app itself. For those items the checklist shows
the reason and a join code for the desktop app.

## The first screen

A fresh app asks what the desktop app's welcome tour asks first (`web/TourWhere.tsx`): "Do you already have a Taskdesk
server?"

- **No, set one up for me** (preselected): the provider list, then the provider's API token, the plan (region and
  size with its price) and Create. Then the install, live, and the join at its end.
- **Yes, I have a code**: the scanner (and paste, or the Tailscale details by hand). Every Taskdesk code works here:
  a phone code (`token` in it), a computer's join code (a new server's setup code, Add a computer) and a Tailscale
  pairing link.
- **Taskdesk Cloud**: coming soon.
- **Try the demo**: a small link below.

## Create my server on the phone

The phone runs the desktop app's own files, unchanged, in a hidden web view: `electron/cloudcreate.cjs` (the provider
adapters), `electron/createflow.cjs` (the flow: one server per Create, the pending record, the lookup by request id),
`electron/setupwatch.cjs` and `electron/setupclaim.cjs` (the setup token, the sealed reports of the setup relay),
wired up by `electron/phonesetup.cjs` and loaded by `electron/phoneloader.js` (a small `require` with the little of
Node these files use). `scripts/phonesetup-bundle.mjs --write` puts them into one file for both apps
(`ios/Taskdesk/phonesetup.bundle.js`, `android/app/src/main/assets/phonesetup.bundle.js`); `pnpm test` fails when a
copy is out of date, so a change to these files reaches the phones in the same PR.

The app does the network calls (`request`: a web view could not call a provider's API across origins), https only,
and keeps three records the flow asks it to (`persist`): the pending record (request id, provider, the setup token;
never the provider token), the setup being watched and the servers made and not joined yet, in the phone's secure
storage (Keychain, Android's encrypted preferences). The provider token is pasted into the app, sent once with the
`token` action and lives only in the web view's memory, as in the desktop app.

The phone cannot send UDP from a web view, so 3478/udp is not checked from the phone (443/tcp is, as on the
computer).

## The join with a computer's code

A computer's join code has no phone-listener token. The phone joins the Taskdesk network with it (target port 80, the
web UI, where the network names the person), asks for its own token with `POST /api/mobile/token`
(`phoneTokenReply` in `server/mobile.ts`: the person only, never an agent; `{token, target}`), then talks to the phone
listener on `target` (5272) with that token. The node's state folder is per control host, so the node keeps its keys.

## The tour and the checklist

After the join the app runs the server's welcome tour (`GET`/`POST /api/onboarding`): it registers its screens (name,
use, model, GitHub, the cards), the model step adds a Claude account with the same flow as Settings › Accounts, and
GitHub signs in by device code (`POST /api/github/login`, then `GET /api/github/login/<id>` for the one-time code,
`server/ghdevice.ts`). Finishing starts the setup session (`then: "agent"`), and its chat has the checklist
(`GET /api/setup-items`) as a sheet: per item I did it, Later and No; an item with `phone` (`server/setupitems.ts`)
shows its reason and a computer join code (`POST /api/mesh/join`). The phone listener allows these calls
(`allowed` in `server/mobile.ts`).
