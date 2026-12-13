# Website logins from 1Password

Taskdesk's own vaults are the default way now (docs/passwords.md); they plug into everything below as the manager
`taskdesk`. This page covers the connected password managers and the approvals both share.

Agents sign in to websites with logins from the person's 1Password, in the server browser and in the person's own
Chrome on their computer (`browser_mac` through the Taskdesk extension). Taskdesk types the username, password and
one-time code into the form of the agent's own tab; the agent never sees them. This is the
way to give agents website logins (the server browser loads no password manager extension).

Code: `server/sitelogins.ts` (tiers, approvals, the in-memory secrets), `server/loginflow.ts` (what the tools do),
`server/loginfill.ts` (the fill over CDP), `server/onepass.ts` (the `op` CLI, TOTP), `server/sealed.ts` (sealed
tokens), `server/routes/sitelogins.ts` (setup API), the phone half in `server/mobile.ts` (`/api/vault/logins/…`) and
`ios/Taskdesk/WebLogins.swift`, approvals on the Mac in `server/loginsonmac.ts` (server) + `server/loginsmac.ts` and
`native/loginskey.swift` (Mac), the setup in `scripts/logins-setup.ts`, `op` on the server from
`scripts/install-op.sh`. Bitwarden and KeePassXC: "Other password managers" below. Tests: `server/sitelogins.test.ts`,
`server/loginsmac.test.ts`, `server/pwmanagers.test.ts`.

## Tiers

Each person has 1Password vaults in three tiers. Every vault is read through its own 1Password service account on
that one vault only.

| Tier | Example vaults | Where the token is | A fill |
| --- | --- | --- | --- |
| free | "Agents" (business account) | the server, a service-only file (`/srv/taskdesk/secrets/onepassword/<person>/<vault>`, 0600, user `taskdesk`) | at once |
| on request | "Agents (on request)" (business), "Private (on request)" (Families) | only sealed to a key in the person's iPhone Secure Enclave, and to one in their Mac's once the iPhone is paired with it | after Face ID on the iPhone or Touch ID on the Mac |
| item (one item per approval, the default for everything not free) | "Work (Approval)", "Private (Approval)" | nowhere on the server: a read+write token in the person's Mac Keychain only | after Face ID or Touch ID, and only the approved item(s) reach the server |

Everything outside these vaults cannot be reached (service accounts cannot read Private/Personal/Employee vaults).

## How a fill works

1. The agent calls `login_fill {reason, url?, item_id?, browser?}` (or `login_otp`, `login_list`). Taskdesk takes
   the task's tab (the one the agent used last, or the one whose address contains `url`): `browser: "server"` in the
   person's server browser, `"computer"` in the person's own Chrome (below); without it, of the two the tab the agent
   used last (`pickTab` in `loginfill.ts`; `loginTab` in `browser.ts`).
2. It finds the login items whose website host fits the tab's host (`hostMatch`), best fit first: the same host
   (`www.` counts as the same), then the tab on a subdomain of the item's host, then any host on the same registrable
   domain (a `dashboard.stripe.com` login fills on `connect.stripe.com`, so that a login is not
   missed only because the item's address differs a little). The registrable domain comes from the Public Suffix List
   with its private part (`tldts`), so apps on shared hosts stay apart: `evil.vercel.app` gets nothing of
   `good.vercel.app`, and `github.com.evil.io` nothing of `github.com`. Only the best tier is offered: on
   `staging.example.com` a login for staging beats one for `app.example.com`; prod's login comes only when there is
   no staging one. https only; never localhost or an IP address (any local user of the shared server can open a port). Several items fit: the
   agent gets titles, hosts, vault and `item_id` (no secrets) and calls again with one.
3. Free vault: Taskdesk fetches the item with the stored token and fills. On request: see below.
4. The fill: Taskdesk's own CDP client attaches to the tab, makes an isolated world in its main frame and calls one
   function there with the values as its argument. The function checks `location` again (a navigation since the
   server's check gets nothing), fills username + password, or the one-time code when the page shows a 2FA field
   (also one box per digit), or only the username on a first step, fires input/change events and sends the form. The
   isolated world keeps the function from the page's own scripts, not from the agent: an agent with DevTools on the
   same tab sees the world's context and could use it. The form is sent only when it goes to https on the tab's site
   (the button's `formaction`, else the form's `action`: the tab's host, the item's hosts or the same registrable
   domain); else the fields stay filled, nothing is sent and the agent is told where the form would go (`notSent`).
   It returns only which kinds of fields it filled.
   Frames: the tab's child frames (and its out-of-process iframes) take part too, each checking its own address, so
   a frame of another host gets nothing. The one exception is a short fixed list in the code (`FRAME_LOGINS` in
   `server/sitelogins.ts`) of sign-in widgets a site embeds from another host, e.g. Apple's `idmsa.apple.com` in
   App Store Connect and the Apple Developer site: such a frame fills only as a child frame whose top page
   (`location.ancestorOrigins`) is still https on the exact host the server checked; agents cannot add to the list.
   When no frame fills but a refused frame has login fields, the agent hears which host that frame is on instead of
   "open the sign-in form".
5. Each fill is logged (site, item title, tier, task; never a value): an activity row in the task, the grant's list
   on the iPhone, a line in the service log.

The one-time code is made by Taskdesk from the item's TOTP secret (RFC 6238), so `login_otp` needs no new 1Password
call.

### In the person's own Chrome (browser_mac)

Sites that block the server browser (shops, banks) are opened by the agent in the person's own Chrome through the
Taskdesk extension (`browser_mac`, `server/chromebridge.ts`). `login_fill` and `login_otp` work there the same way:
host match, approvals, the in-page address check (`fillTab`) and the activity row are unchanged.

- Which tab: only a tab a live `browser_mac` connection of this task has an open session on (a tab the agent opened,
  its popups, or one of the person's tabs shared with this task), newest use first (`bridgeTaskTab`). The person's
  other tabs and other tasks' tabs are never filled.
- Taskdesk's own calls: the fill runs on the server (`bridgeFill`), not through the agent's MCP server. The extension
  lets one client drive a tab at a time, so the calls go as the task's client that holds the tab, in its session on
  the tab, with ids of Taskdesk's own (`td-<random>-n`): their answers go to Taskdesk only, never to the client, and a
  client may not use such ids, and a late answer is dropped too. Only `Page.getFrameTree`, `Page.createIsolatedWorld`
  and `Runtime.callFunctionOn` go to the tab; attach and detach keep the agent's session.
- The agent shares the debugger session: Chrome gives the extension one debugger per tab, and the fill's calls run in
  the agent's own session. So the agent sees the events of the fill (the isolated world's context appears) and could
  act in that world. What keeps the values from it is the scrub below, and while the scrub holds values the bridge
  refuses `Debugger.*` (pausing the fill's function to read its argument) and `Fetch.*` (reading or changing the sent
  request) to every agent client of the person.
- Reconnects: when the extension reconnects or goes away, every client's sessions end (told with
  `Target.detachedFromTarget`); a tab is offered for a fill again only after the client attached anew. When the
  extension connects, the plain tunnel connections of that person's agents (below) are closed.
- Scrub: before the first value is typed, the bridge's `Redactor` (the same as the server browser's, `cdpmux.ts`)
  replaces the password for 30 minutes and the one-time code for 10 minutes in every frame the bridge sends to any
  agent client of the person, and drops posted form bodies (`postData`, `postDataEntries`). The same scrub covers the
  tab titles and addresses of the tabs API (`GET /api/chromebridge/tabs`, sharing errors) and of the claims in the
  bridge's status: an agent could set a title or an address to the filled value and read it back there.
- Limits: frames of another site in their own process (cross-origin iframes) are not reached there (the extension
  shows no frame targets); the main frame and same-process frames are. Cards (`card_fill`) and `sms_code` fill only
  in the server browser.
- The Taskdesk Chrome profile shared over the SSH tunnel (`macbrowser.ts`, used only while the extension is not
  connected) gets no fill: an agent's `browser_mac` there is a plain DevTools connection to that Chrome, with no tabs
  per task and no place to scrub. `login_fill` then says so (`TUNNEL_NO_FILL`).

### Sign in with Google, Microsoft or Apple

Many sites have no password of their own: the person signs in with Google, Microsoft or Apple. The login that counts
is then the provider's account, so it is the one to keep in a vault:

- On the provider's own sign-in page, a login saved for any of the provider's domains fits (`IDPS` and `idpOf` in
  `server/sitelogins.ts`, a fixed list): Google `accounts.google.com` takes logins for google.com and gmail.com;
  Microsoft `login.microsoftonline.com`, `login.live.com`, `login.microsoft.com`, `account.live.com` take logins for
  microsoft.com, microsoftonline.com, live.com, outlook.com, hotmail.com, office.com, microsoft365.com; Apple
  `appleid.apple.com`, `idmsa.apple.com`, `account.apple.com` take logins for apple.com, icloud.com, me.com. Only on
  those exact hosts (the lowest tier of the host match), never on another page of these domains.
- When no item fits a site, `login_fill` and `login_list` tell the agent to look for the "Sign in with …" button and
  call `login_fill` again on the provider's page; on that page, an account already signed in in the server browser
  needs only a click in the account chooser.
- Without a password manager: the person signs in to the provider once in the server browser (⇧B). Its session then
  covers every "Sign in with …" button there. Sensitive sites are wiped after a turn, but the providers' sign-in
  pages are not on that list.
- 1Password's own "Sign in with" records (saved by its browser extension) hold no password and are not shown to the
  CLI as such: they are not used. Save the provider's login itself instead.

## On-request vaults

- At setup the token is sealed to the iPhone's key for the purpose `release` ("Sealed tokens" below). The server
  stores only the ciphertext.
- A fill without an approval asks the phone: a push, and the request on Settings → Protected (site, item, vault, task,
  reason). Requests of one task within 2 minutes join the open request: one push, one card, one Face ID. The phone
  approves the revision it showed (`rev`): an item that joined since is refused until the person looks again; once
  approved, nothing joins. At most 4 requests per task in 10 minutes. A site with no known item asks for one vault
  at a time.
- Approve: Face ID, the phone opens the sealed token(s) and sends them over the phone listener (Tailscale + the
  person's bearer token). A token must hash to the one of the vault's setup (`tokenHash`). Taskdesk fetches exactly the request's item(s) with them (one `item get` each; a site with
  no known item first lists the vault's titles and URLs once) and drops the token right away. Only those items'
  secrets (username, password, TOTP secret) stay in the service's memory, for 2 hours (`minutes` per person,
  default 120), for that task and those sites. A new site or another task asks again.
- End now on the phone, the end of the time, or a restart forget them. Deny is final for that request.
- A request has no time limit: it stays open (on the phone, on the Mac and in the app) until the person approves or
  denies it, also across a restart of the service (it holds no secret: task, reason, sites, item titles). It closes
  when its task is archived, deleted or handed over to another person (`server/taskapprovals.ts`, `endedBy: task`,
  no message to the agent). An approval that was still being fetched when the service restarted is open again as a
  new revision (the opened tokens were in memory only), so the person approves once more. A late approval reaches
  the agent as a message ("approved … call login_fill again now"), whenever it comes. The same holds for cards,
  1Password changes, protected connectors, SMS codes and the Mac guard. What an approval made still ends at its own
  time (the 2 hours above, one fill, a signed grant's `notAfter`), and each signed text keeps its own short validity
  (`SIGNED_MS`, `CHANGE_SIGNED_MS`): the phone signs the text it got with the request list, so a sheet left open past
  it needs a reload.
- Because a request stays open, asking again never piles up requests, and a late approval only ever covers what the
  person saw:
  - Website logins: a task's new request joins its open one from the last 2 minutes, or its open one for the same
    site however old (new items, sites or reason: a new revision, shown again; an approval of the older revision is
    refused).
  - Cards: a new `card_fill` on the same site replaces the task's open card request (`endedBy: replaced`). An
    approved card fills only a call with the same card, the same amount and the same submit; another one asks again.
  - Mac guard: a later job of the task with another command updates the open request (a new revision): the Mac's
    dialog is replaced, the phone shows the new command, and an approval signed for the old text is refused. A
    one-job ("every time") approval covers only the command it showed.
  - Every kind keeps at most 10 open requests per task (a new one closes the oldest, `endedBy: replaced`); logins,
    cards and SMS codes also take at most 4 new requests per task in 10 minutes.
  - At start, Taskdesk closes the open requests of tasks that are gone or archived (unless a workflow of the task
    still runs) and Mac guard requests for a Mac that is no longer paired (`closeAtStart` in
    `server/taskapprovals.ts`).
  - An open 1Password change (`login_change`) keeps its proposed new values (a new password included) in
    `site-logins.json` (0600, service only) while it is open, since it must survive a restart to be approved later;
    they are dropped once it is approved and made, denied or closed.
- A failed approval is not a denial. When Face ID passed but the phone could not do it (1Password's SDK, the network,
  a rate limit, a provider that refused the sign-in), the phone reports it (`POST /api/vault/logins/<id>/fail` or
  `/api/vault/grants/<id>/fail`, `{error}`): the request ends (`ended`, `endedBy: error`, `failedOn: phone`) with a
  readable reason (`server/vaulterrors.ts`, one mapping for the iPhone and the Mac) and the agent is told it may ask
  again. The popup shows the reason with Try again (`…/retry`: the same request once more, a new id) and Later.
- A 1Password rate limit (on the iPhone, or the Mac's `items-cannot … limited`) pauses that vault for an hour on the
  server too (`paused` per person): `login_fill` and `card_fill` then say until when at once and ask no device.
- Approve, deny and end exist only on the phone listener, not in the app's API (so neither the web app nor an agent's
  `api` tool can approve).

## Sealed tokens

Every vault token that is stored on the server for a device (never in the clear) is sealed with the same ECIES on
every end: `server/sealed.ts` (server, Mac setup, the Mac's companion share), `ios/Taskdesk/Sealing.swift` (iPhone),
`android/.../secure/Crypto.kt` (Android) and `native/loginskey.swift` (the Mac's Touch ID helper, opens only).

- Ephemeral P-256 key → ECDH with the recipient's key (iPhone/Android Keystore or Secure Enclave, the Mac's Secure
  Enclave) → HKDF-SHA256 (salt `taskdesk-logins/v1`, info = ephemeral key ‖ recipient key, 32 bytes) → AES-256-GCM
  with a 12-byte nonce. Stored as `{v: 2, epk, box: nonce ‖ ciphertext ‖ tag, kid}` (base64; `kid` = the
  recipient key's code).
- The AAD binds the box to what it is for: `taskdesk-seal/v2\n<purpose>\n<person>\n<vault slug>`. A field with a
  line break is refused on every end (two different triples could otherwise give the same text).
- Two purposes, because the same vault token is sealed for two uses that must never mix:

| Purpose | Which boxes | Who opens it, for what |
| --- | --- | --- |
| `release` | an on-request vault's `sealed` (to the phone) and `sealedMac` (to the Mac); the phone reseals its copy to the Mac's key with the same purpose when it adds the Mac | the phone or the Mac, after Face ID / Touch ID for one approval, and hands the token to Taskdesk for that request |
| `keep` | the phone's own read+write token of an item or free vault (`sealed` of those tiers, sent as `listTokens` / `itemTokens`): from the setup (`--item`, `--phone`), the paired Mac's companion share, or the phone's own "Add a vault" | only the phone, to read, list or change 1Password itself; it never leaves the phone |

- Why: the server decides which tier a vault has and which box goes into which field of an approval. Without the
  purpose in the AAD a broken-into server could set an item vault to "on request" and put the phone's own `keep` box
  into the approval's `sealed`: the phone would open it after Face ID and send the read+write token out. Now each
  device opens an approval's boxes only as `release` and its own tokens only as `keep`; a box sealed for the other
  purpose fails its GCM tag. This holds also for a vault the phone has never seen (a new phone, a reinstall), where
  the phones' memory of item vaults (`ItemVaults`, "One item per approval") cannot help. The Mac opens only `release` boxes (it keeps its item tokens in its Keychain, unsealed).
- Tests: `server/sealed.test.ts`, `ios/TaskdeskTests/SealingTests.swift` and `android/.../CryptoTest.kt` open the
  same boxes, `server/sealed.cases.json` (made once by `scripts/sealed-cases.ts` with a throwaway key), each for its
  own purpose only, and refuse a box of before.
- Boxes of before (v 1, AAD `taskdesk-logins/v1/<person>/<vault>`, from older builds) are not read any
  more and there is no fallback: the server treats them as missing (`isSealed`). Item vaults the paired Mac holds come
  back to the phone by themselves (companion share, `phoneNeeds`); on-request vaults and vaults added on the phone
  alone need their setup again.

## Devices: the phone and any number of computers

A device holds the keys of the person's vaults: the phone (its Secure Enclave key, Face ID) and each computer (a Mac:
its Secure Enclave key, Touch ID, `native/loginskey.swift`; a Windows PC or a Linux desktop: the desktop app's key,
below "Windows and Linux"). A person can set up any number of computers, Mac, Windows and Linux mixed. Each works
alone, and linking gives each the other's vaults, so there is one set of vaults however many devices hold them
(`server/computerkey.ts`, the server's half).

- **A computer alone:** Settings › Passwords › Your devices lists each connected computer that is not set up yet with
  its own Set up (C for the first; ⌘K; the person's own click, `POST /api/site-logins/computer` with that computer's
  channel id `mac`, never an agent): its helper or desktop app makes its logins key (`logins-key` over the computer
  channel to that computer, `registerComputerKey` in `sitelogins.ts`, kept in `computers` with its `node`). From then
  on every vault that asks or never fills is sealed to every computer set up (`keepComputers` for each computer's own
  reading, `sealedComputers` for an approval's `release`: one box per computer, its `kid` names the key), also without a
  phone. The same computer with another key needs `replace` and drops only that key's copies.
- **Several computers:** each is a row of its own under Your devices (its name, Mac, Windows PC or Linux computer, how it
  keeps its key and asks, Remove). A request goes to every computer whose approvals count, each with the boxes sealed to
  its own key (`askOnMac`, `macAskOf(g, key)`), and to the phone; any one decides, the other dialogs close. An answer
  counts only from a computer that is set up (`computerByNode`, the channel id of the answering connection).
- **Removing one computer** (its row's Remove, the phone, or unpairing it): only its boxes and keep copies go
  (`removeMacKey` with its key or channel id, `onComputerRemoved`); the phone and the other computers keep theirs and
  keep approving, and its open dialogs close.
- **Files from before several computers:** the one computer (`mac`, each vault's `sealedMac`, each stored vault's
  `keepMac`) moves into the lists the first time the file is read (`migrateComputers`, `migrateKeep`; nothing is added
  twice). The old field names are read until `COMPUTERS_COMPAT_UNTIL` (30.06.2027); a key of before has no channel id
  and stands for the default computer until it is set up again. `/api/site-logins` keeps `mac` (the computer of the
  phone's last pairing) next to `computers` for phone apps of before, until the same day.
- **The phone alone:** as before (On-request vaults, docs/passwords.md "On the phone").
- **Linked:** the pairing's one code covers the phone's key and the computer's logins key (below). Linking (the
  phone's "Link with your computer") does not turn the Computer guard on: the guard is a switch of its own on the
  computer (⇧D, Touch ID there), and it stays as it was. The phone's half:
  right after it, the phone seals its copies of each vault to the computer key itself (`setMacKey` with `sealed` for
  release and `keep` for reading, `macKeep` in the phone's logins page lists what the computer lacks). The computer's
  half (`shareToPhone`): the vaults only the computer holds go to the phone. The computer seals them to the phone key
  only when the phone it trusts signed that key (`trustedLoginsKey`), after Touch ID there (`logins-share`, the
  helper's `open` with purpose `keep`); the server only stores the boxes (`setKeepPhone`). It runs when the computer
  connects and after either half; at most one dialog an hour for the same list, and the person's "Give phone n vaults"
  asks at once. A vault made while both keys are known is sealed to both at once. With several computers the phone links
  with each through its own pairing (the phone pairs with the default computer, ⇧D); `macKeep` lists what the computer
  of the last pairing lacks, and each computer gives the phone its own vaults on its own (`shareToPhone` per computer).
- A `keep` box never opens as a `release` box (the AAD names the purpose), so an approval cannot hand the server a
  device's own reading copy.
- Approvals with Touch ID count without the Computer guard only with a key bound to Taskdesk's signed helper (next
  section); a key in the key file still needs the guard (an agent that runs commands on the computer could swap that
  helper).

## Windows and Linux

A Windows PC or a Linux desktop is a device exactly like the Mac: the same server path (`computerkey.ts`,
`registerComputerKey`, `keepMac`/`sealedMac`, `macShareNeeds`, `loginsonmac.ts`, `removeMacKey`), the same messages
over the computer channel (`logins-key`, `logins-share`, `logins-ask`/`logins-local`, `logins-dismiss`, the pairing's
`guard-pair-begin`/`guard-pair`, and `guard-unpair`), the same boxes and the same dialog text. Only the desktop app's
end differs from the Mac's helper: `electron/devicekey.cjs`, answered by `electron/computeragent.cjs` while the app
shows a server (caps `logins-key`, `logins-share`, `logins-ask`, `guard-pair2`, `guard-unpair`).

- **The key:** a P-256 key the app makes (node:crypto). Its private half is kept by Electron's `safeStorage`, in
  `device-key.json` in the app's own folder (the channel's file.read/file.write never touch that folder):
  - Windows: DPAPI (`store: dpapi`), which ties it to the Windows sign-in on this computer. The file sits in the
    user's profile, which only that user (and administrators) can read; the 0600 mode means nothing on Windows.
  - Linux: the desktop's keyring through the Secret Service (GNOME Keyring, KeePassXC or any other provider), or KWallet
    6 or 5 (`store: keyring`), with mode 0600. Electron picks a keyring by the desktop's name only, so on Hyprland, Sway,
    i3, an unset desktop and others it would pick none: at its start the app asks D-Bus which keyring answers
    (`org.freedesktop.secrets`, `org.kde.kwalletd6`, `org.kde.kwalletd5`, running or activatable, through `dbus-send`
    or `gdbus`) and passes Electron's `--password-store` for it (`busNames`, `pickPasswordStore` in `devicekey.cjs`):
    a Secret Service first, then KWallet 6, then 5. On KDE Electron's own choice stays (a key it kept in KWallet stays
    readable). The person's own `--password-store` or `TASKDESK_PASSWORD_STORE` wins.
  - Linux where no keyring answers (`basic_text`): `safeStorage` would only obfuscate with a fixed password there, so
    the key is kept plainly in that 0600 file (`store: file`), and Settings › Passwords › Your devices says so.
  - The app checks that the private half it reads fits the public half it gave the server; a keyring that is locked or
    gone gives an error, not a new key.
- **The person's yes:** each release and each "give your phone these vaults" asks in the app's own dialog, with the
  Mac's words (what opens, for which task and sites). After a yes:
  - Windows with Windows Hello set up asks Windows Hello too (face, fingerprint or PIN; `presence: hello`), through
    `UserConsentVerifier` in Windows PowerShell 5.1, which projects WinRT (the text goes in the environment, never on
    the command line). A key set up with Hello keeps needing it: when Hello is not there later (busy, turned off),
    nothing opens, never the dialog alone. Only a settled answer of Hello's check (available, not set up, turned off by
    policy, no device) is kept for the app's run; a busy or failed check is asked again next time. The app's window comes
    to the front first and owns Hello's prompt (`IUserConsentVerifierInterop.RequestVerificationForWindowAsync` with
    its window handle, `deviceFront` in `main.cjs`), so the prompt opens in front of it; where that call fails, the
    plain one as before. The app's own dialog is modal to its window, which comes forward and takes the focus first.
  - Windows without Hello (`presence: dialog`) has the dialog alone.
  - Linux has no Touch ID equivalent: the dialog is the check there (`presence: dialog`).
  - A no answers the server with a no. A failure (the key cannot be read, Hello failed without the person's no) is
    logged and sends no answer, so the request stays open on the phone instead of being denied.
  - Only boxes sealed to this computer's own key are shown (`kid`); a request for another key (a Mac set up before)
    shows no dialog.
- **Why not a Windows Hello key:** Hello's own keys (KeyCredentialManager) only sign with RSA; a sealed box needs ECDH
  on P-256. So Hello checks the person, and the key itself stays with DPAPI. That is weaker than the Mac's Secure
  Enclave, where every use of the key needs the finger: on Windows and Linux a program running as the same user can
  ask DPAPI or the keyring for the key without asking the person.
- **Commands there always ask** (`allowedHere` in `computeragent.cjs`): once the app holds a key, it asks the person
  before every task's first command, file action or Chrome install there, even when the server says "Run on my computer
  without asking" (`auto`). The server's word alone must not let a command run unasked that could read the key as that
  user, and only the app can hold that line, so the server counts the approvals of a Windows or Linux computer always
  (`macTrusted`). Within a task the person allowed there (8 h), its commands could still read the key; Your devices
  says so.
- **The dialog is not a hardware check:** a program of that user that can click on the screen (an agent with computer
  use, `xdotool` on X11, UI Automation on Windows) could press the dialog's button. Taskdesk's own agents reach the
  screen there only through commands the person allowed; Windows Hello's prompt runs on the secure desktop and cannot
  be clicked that way, which is why a key set up with Hello keeps needing it.
- **Linking:** the Mac's pairing (v2): the phone's "Link with your computer", one code on both, confirmed in the
  app's dialog. The app then trusts that phone's key for `trustedLoginsKey` (`device-pairing.json`). There is no
  Computer guard on Windows and Linux: the hello's `guard` says `on: false`, and the web shows no guard row for them.
  "Stop approvals on this phone" sends the signed unpair (`guard-unpair`).
- The server keeps `platform`, `store` and `presence` with the computer key (`registerComputerKey`; the phone's
  signature keeps them, `setMacKey`) for Your devices. `bound` is the Mac's alone and is never kept for them.
- Tests: `electron/devicekey.test.cjs` (the stores and dialogs mocked, the boxes, codes and texts checked against the
  server's own `sealed.ts`, `macguardsig.ts`, `loginsmac.ts`, the channel's messages), `server/computerdevice.test.ts`
  (the server's path against the app's real end: set up, release, linking both ways, unpair, trust, removal).

## Bound to the signed helper

The computer's logins key can be bound to Taskdesk's own signed helper, so no other program on that computer can use
it, also not one that runs as the same person (an agent with a shell there):

- The released helper is a small app bundle, `TaskdeskLogins.app` (`scripts/desktop-mac.mjs`), signed with Taskdesk's
  Developer ID and a Developer ID provisioning profile of the App ID `dev.taskdesk.app.logins`
  (`scripts/mac-sign.mjs` step 7, the secret `MAC_LOGINS_PROFILE_B64`). The profile grants it one keychain group,
  `TEAM.dev.taskdesk.logins` (the team is read from the profile at signing). macOS starts a program with that
  entitlement only with a valid profile of the same team, so no one else can sign a program into the group.
- With the entitlement, `native/loginskey.swift` keeps the Secure Enclave's blob in the data protection keychain in
  that group (not in the key file); the key file holds only `{v: 2, publicKey, bound: true}`. Every use still needs
  Touch ID. An agent can start the signed helper, but it shows its dialog and needs the finger; it can neither read
  the key nor swap the helper for one that holds it.
- The desktop app carries the bundle (`Resources/service/bin`). A computer that runs Taskdesk from a checkout gets the
  same signed helper: each desktop release also publishes `TaskdeskLogins-<stamp>-darwin-<arch>.zip`, and
  `install.sh` fetches the one whose stamp names this checkout's `native/loginskey.swift`, checks it (signature,
  identifier, notarized Developer ID, the keychain group) and puts it at `~/.taskdesk/bin/TaskdeskLogins.app`, which
  the service prefers (`server/loginsmac.ts`). Until a release carries a changed helper source, a signed helper of
  before stays. A helper built on the computer (no release yet, `TASKDESK_SIGNED_LOGINS=0`) keeps the key in the file
  as before (v 1) and refuses to touch a bound key.
- The server stores `bound` with the computer key (`registerComputerKey`; the phone's signature of the same key keeps
  it, `setMacKey`). `server/loginsonmac.ts` asks the computer and takes its approval when the Computer guard is on
  or the key is bound (`macTrusted`). Item vaults (one item per approval) still need the guard: there the computer
  acts with its own 1Password token, not with the bound key.
- A key made before (v 1): Settings › Passwords › This computer › Bind key (C; the hello says `logins-bind` once the
  helper there can bind) makes a new bound key (`key --rebind`, `setUpComputer(replace)`). The new key cannot open the
  old key's copies, so Bind waits until no vault lives only on this computer (give them to the phone first), and the
  phone links again with a new pairing (it seals its vaults to the key the pairing covers).
- Left open: the dialog's text comes from whoever starts the helper, so an agent could show a request that reads
  like another one; the person still has to give the finger for it. A Mac without the profile's team (a fork's own
  build) has no group: its key stays in the file.

## On the Mac (Touch ID)

Once the person paired their iPhone with their Mac (iPhone → Settings → Your Mac → Pair, the Mac guard), an
on-request login can also be approved there, with Touch ID (or the Mac's password), whichever device answers first.
There is no step of its own: the one pairing covers both (the older "Add this Mac" step is gone).

- The key: `native/loginskey.swift` (built by `install.sh` into `~/.taskdesk/bin/taskdesk-logins`, like the Mac
  guard's helper) makes a P-256 key in the Mac's Secure Enclave with `[.privateKeyUsage, .userPresence]`: it cannot be
  exported and every use needs Touch ID or the password. `~/.taskdesk/logins-key.json` (0600) holds only the
  Enclave's wrapped blob (useless on any other Mac) and the public key; the Mac channel's `file.read`/`file.write`
  refuse it.
- The Mac guard must be paired, unless the key is bound to the signed helper ("Bound to the signed helper"): without
  either, any agent could run commands on the Mac and replace the helper with one that holds a plain key and approves
  without Touch ID. Such a Mac is neither asked nor can it approve, and unpairing (Turn Mac guard off on the iPhone)
  removes the Mac's logins key and its sealed copies on the server.
- The pairing (`server/macguardsig.ts` `pairCode`/`pairCommit`, the same in `ios/Taskdesk/MacGuard.swift`), commit
  then reveal:
  1. The phone makes a fresh 16-byte nonce and sends only a commitment, `SHA-256("taskdesk-pair/v2/commit\n" + phone
     key + "\n" + nonce)` (`POST /api/vault/mac/pair/begin` → `guard-pair-begin`). The Mac keeps it (one at a time,
     6 minutes, used once) and answers with its logins key (the helper makes it if there is none,
     `taskdesk-logins key`; no helper: `null`) and a fresh nonce of its own.
  2. Now the phone reveals its key and nonce (`POST /api/vault/mac/pair` → `guard-pair`); the Mac refuses them unless
     they fit the commitment. Both show the code `SHA-256("taskdesk-pair/v2\n" + phone key + "\n" + logins key +
     "\n" + phone nonce + "\n" + Mac nonce)`, 64 bits as XXXX-XXXX-XXXX-XXXX; the Mac computes it with its own logins
     key and nonce (never from the server) and shows it in its Trust dialog. A server in between must fix what it
     shows each side before it can know the other side's code: one try in 2^64, no grinding. A pairing without the
     commitment (an older iPhone, or a server that skips it) is refused by the Mac.
  3. The Mac keeps the phone key (and the logins key, `mac-guard.json`); the server notes which logins key the Mac
     said it used (`notePairing`).
  4. The phone does not take the server's "paired" as proof: it asks the person "Did your Mac show exactly
     XXXX-…, and did you click Trust there?". Yes, then one Face ID: the phone keeps that logins key (never takes it
     from the server later), signs `{"key":…,"kind":"logins-mac-key","v":1}` with its Mac guard key, opens its own
     sealed copy of each on-request token and seals it to the Mac key on the phone; only the new ciphertexts and the
     signature go to the server (phone listener only, `/api/vault/logins/mac/approve`, `setMacKey`). The server takes
     only the key the last pairing covered and only with the signature of that pairing's phone key. Face ID
     cancelled: Settings → Your Mac asks again (Face ID only, no code), also when the app comes to the front.
  iPhone and Mac must both be updated (a Mac refuses the old pairing, an old Mac tells the phone to update it). A Mac
  paired with an older version (that code covered only the phone key) needs **Pair again** once (Settings → Your Mac)
  for Touch ID approvals. A new pairing that covers another logins key drops the old Mac key and its copies. Remove
  (⇧D, or on the phone) drops the Mac's copies; only a new pairing adds them back.
- Left open: the logins key is what the helper `~/.taskdesk/bin/taskdesk-logins` on the Mac reports. Something that
  ran on the Mac as the person before the pairing (when no guard stops it) could have swapped that helper, or the
  Taskdesk service itself, which would defeat the Mac guard as well. Pair only a Mac you trust.
- Later setups (`logins-setup.ts` on the Mac) seal each on-request token to both keys, but to the Mac key only when it
  is this Mac's own key (the helper's `pubkey`) and the iPhone this Mac trusts for the Mac guard signed it
  (`--no-mac` seals to the phone only). A setup run without the Mac copy drops the old one (it would hold an old token).
- A request: when it opens (and when an item joins, 2 s after), the server sends `logins-ask` with the request and the
  Mac's sealed copies to the Mac (`server/loginsonmac.ts`); the Mac (`server/loginsmac.ts`) posts a notification and the
  helper shows the request (task, sites, logins with their vaults, reason, how long) with "Approve with Touch ID" /
  "Deny", one at a time. Approve: Touch ID, the helper opens the tokens and they go straight back over the Mac channel
  (`logins-local`), into `approveLogin` like the phone's (the same checks: the revision shown, `tokenHash`, only the
  request's items). The app shows open requests in the sidebar ("Show on Mac" shows the dialog again; the app itself
  cannot approve). The first approval wins (the other is refused: the request is not pending any more), a deny wins
  over a later approval and over one still fetching; the other device's card closes (`logins-dismiss`, the phone's
  list reloads). Grant semantics are the same (task + site, 2 h, bundling).
- Each time the Mac connects (after sleep, or a restart of either side) the server sends its open requests again
  (`reaskAllOnMac`, and `items-ask` on `items-hello`); the Mac shows one dialog at a time and skips one it shows
  already.
- Without the helper (no `swiftc`) or with a vault that has no Mac copy, only the iPhone approves.

## One item per approval (item vaults)

Code: `server/itemlogins.ts` (the shared texts and checks), `server/itemsonmac.ts` (the server's half),
`server/macitemlogins.ts` (the Mac's half), `server/vaultops.cjs` (reading and writing 1Password through the official
SDK, the one piece of code the Mac and the iPhone both run), `server/vaultsdk.ts` (the Mac's SDK clients), the iPhone
in `ios/Taskdesk/WebLogins.swift` and `ios/Taskdesk/OnePassword.swift`, the helper's `confirm` and `token-*` commands in
`native/loginskey.swift`. Tests `server/itemlogins.test.ts`.

The problem it solves: an on-request vault hands the server the whole vault's token for the seconds of an approval, so
one approval for Canva would let a server that is broken into at that moment read the bank logins of the same vault
too. An item vault never gives the server a token.
Both phone apps enforce it themselves: they remember every vault they have seen as an item vault (and their own tokens
of vaults they added) and refuse a website-login request whose `sealed` names one (`ItemVaults`, iOS
`WebLogins.swift`, Android `vault/Approve.kt`), so a broken-into server cannot get such a token released with one
approval. That rests on the phone's memory (a vault it has never seen); the box itself refuses too: the phone's own
tokens are sealed for the purpose `keep` and open only as that, never as an on-request token ("Sealed tokens").

- **The Mac and the iPhone each read and write 1Password themselves**, through the official 1Password SDK
  (`@1password/sdk`, pinned in package.json) and the same `vaultops.cjs`. `logins-setup.ts --item "<account>:<vault>"`
  makes one service account with `read_items,write_items` on that vault. Its token goes into the Mac's login Keychain
  (service `dev.taskdesk.logins`; only the logins helper reads it without the Keychain's own prompt;
  `~/.taskdesk/logins-tokens.json` lists the vaults, no token, refused for file.read/file.write), and the same token
  sealed to the iPhone's Secure Enclave key goes to the server (`POST /api/site-logins/phone-token`, `setPhoneToken`,
  the vault's `sealed`, purpose `keep`, "Sealed tokens" below). Only the phone opens it, after Face ID, to use it
  itself; it never comes back, and it never opens as an on-request token to hand out. `--phone` hands a token this Mac has already to the phone (vaults set up before).
  Removing a 1Password vault (item or free) in Settings › Passwords marks it removed on the server (`removed` in the
  person's config): the computer gets `items-forget` (at once, or when it connects next) and deletes its token from
  the Keychain (`forgetVault`, the helper's `token-del`, which asks nothing), and its lists and its shares for the phone
  do not add the vault back. A setup run on the computer after the removal (its vault's `addedAt` is newer) brings it
  back and ends the mark. The setup script's own replacement of a vault of the same name sends `keepOnComputer`.
  The sync reads only the tokens of the item vaults it lists: each read is a Keychain read, and macOS asks again for
  every item each time the helper's code changed (an unsigned build is a new program to the Keychain). The Mac uses the SDK in Node
  (officially supported); the iPhone runs it in a hidden WKWebView (`OnePassword.swift`): the SDK targets Node, so a
  small loader gives it its modules and instantiates its WebAssembly core asynchronously, and its requests go through
  URLSession (1Password's servers allow browsers only from their own sites), only over https to 1Password's own hosts.
  The SDK files come from the npm registry at build time, checked against the sha512 in pnpm-lock.yaml
  (`scripts/onepassword-sdk-ios.sh`, run before every xcodegen; `ios/OnePasswordSDK` is not in the repo). Clients are
  kept a few minutes (a sign-in costs about eight requests).
- **Sync (lists only).** Every 3 minutes for business accounts, once an hour for family accounts (1Password allows
  their service accounts only 1,000 reads a day; a rate limit pauses the vault for an hour), and right after a change,
  the Mac sends each vault's list (title, URLs, username, a card's last 4; no secrets). Usernames and cards are read
  once per new or changed item (`getAll`, in batches). No secret goes to the server: the copies of items sealed to the
  phone ("snapshots") of before are gone and dropped at the next sync. An item added in 1Password since the last round
  (up to an hour on a family account): `login_list {refresh: true}` (or `POST /api/site-logins/sync {vault?}`) asks the
  Mac to read the item vaults' lists now (`items-sync-now`) and waits for them, without the phone.
- **What agents see.** `login_list` shows item vaults with usernames and the vault slug, and searches title, site and
  username (`query`). `login_fill` on a site asks for exactly the items of that site (at most 5), never "any login".
- **Approve on the iPhone.** The phone draws the whole request from the text it signs and from nothing else
  (`releaseText` v2, canonical JSON: grant, revision, person, task, reason, minutes, sites, every vault's name and
  1Password account, each item's vault, id, title, site and a card's last 4, a card's amount and whether Taskdesk
  presses pay; valid 10 min), and signs the byte 0xFF, `taskdesk-logins/shown/v2\n` and that text. Builds before
  signed any string the server sent them; a Swift string is valid UTF-8 and never holds 0xFF, so no such build can be
  made to sign what the Mac takes (also not with the prefix in the text). The Mac also takes only a text that is
  exactly its canonical JSON (no duplicate keys, so the phone and the Mac read the same values). Item checks are
  exact: id, title, and a login's own host (`itemHost`) or a card's last 4 (the card's snapshot holds its last 4 too);
  a card goes only to a card release. After Face ID the phone opens its tokens of exactly the request's vaults
  (`itemTokens`), reads the signed items live from 1Password itself and checks each against what it showed (id, title,
  site or last 4, `LoginsKey.checked`), then sends only their secrets. No Mac is needed. For an item of a vault the
  phone has no token for, it signs the text instead and the paired Mac reads it (`items-read`): the Mac checks the
  signature with its trusted key and its own clock, uses each signature once, reads the items live and checks each.
- **Approve on the Mac.** The same request shows in a dialog (`items-ask`, Touch ID, `confirm`). The Mac first reads
  the items the request names itself (and refuses any whose id, title, site or last 4 do not fit), draws the dialog
  from those reads and its own vault names, and after Touch ID sends exactly the items it showed (`items-local`). Only
  the task, the reason and a card's amount are the server's words there (they decide nothing).
- **Vaults by account and name.** The signed texts name each vault with its 1Password account; the Mac uses a vault
  only when its own list has that slug once, with that name and account. Two vaults of the same name in two accounts
  would share a slug (the server knows vaults by slug): the setup refuses the second one, and a list that has both
  anyway uses neither. The Keychain entry is `<account>/<slug>` (older setups: `<slug>`).
- **Changes.** `login_change` proposes one change (create, edit, delete or archive, move). The person sees it as old →
  new (`changeLines`, never a password) and approves it; the phone signs the change itself (`changeText` v2: the
  canonical JSON of the change with a given password and one-time-code secret only as SHA-256 hashes, the item as it
  was (title, website, username), the vaults with their accounts, task and reason; valid 24 h so a sleeping Mac can
  still run it) and draws its lines from that text (`ShownChange` in `WebLogins.swift`, the same lines as
  `changeLinesOf`; `server/shown.cases.json` holds cases both test). The Mac checks it like a release, takes the
  password and code the server hands along only when they hash to the signed ones, reads the item live and refuses
  when its title, website or username is not the signed old one (a server that shows "Archive Canva" while the id is the bank's gets nothing),
  and runs it through the SDK (no value on any command line or in any file); a new password with `generate` is made
  by 1Password's generator (`Secrets.generatePassword`). When the phone has the tokens of the change's vaults it makes
  the change itself (`changeHere` in `WebLogins.swift`): the change exactly as the text names it, the given password
  and code taken only when they hash to the signed ones (`changeSecrets` in the phone view), the item's title checked
  live against the shown one first; only the outcome goes to the server (`result`). Otherwise it signs and the Mac runs
  it; such an approved change waits for a Mac that is away (also across a restart of the service) and runs when it is
  back. Free vaults can be changed the same way: the setup also keeps a read+write token for them on the Mac.
  A change never opens a vault token on the phone (the phone view lists no vaults for it, so builds before
  `login_change` cannot ask for one either; they send no signature and are told to update), and the Mac shows it in
  its own dialog for item and free vaults alike (`items-ask`, never `logins-ask`). The Mac reports the vaults it holds
  a token for (`changeable` in `items-hello` and every sync round); a change in another one is refused at
  `login_change` with what to run, before the person is asked. A free vault set up before `login_change` has no Mac
  token: run the setup for it again (`--free`). After a change in a free vault the server reads its list again.
- **Approved on both at once.** The server takes the first decision in one synchronous step (`approvingChange`): a
  Touch ID approval on the Mac only claims the request (`items-local` with `claim`) and the Mac runs nothing until the
  server answers with `items-run`, so a deny or the phone's approval that came first wins and the Mac's change never
  runs; the Mac then runs the change it showed and kept, not one the server sends. A deny wins until the change went
  out to the connected Mac (`sentAt`, cleared again when it never left); after that it is refused (the Mac may be
  running it). The Mac runs each request id
  once, whichever way it arrives (`~/.taskdesk/logins-done.json`, refused for file.read/file.write): the same change
  sent again gets the first result.
- **What a broken-into server can do:** fill items the person approved (as before), and keep the phone's sealed
  tokens, which it cannot open. It cannot make the Mac read or change anything without a fresh signature of the iPhone
  or the person's Touch ID, and it gets no secret from the phone beyond the approved items. **A broken-into Mac** has
  the vault tokens (as it has the person's 1Password app anyway). **A broken-into iPhone** while unlocked could open its
  tokens with the person's face; they are the same tokens as the Mac's: revoke the service accounts in 1Password.

## Credit cards

Agents can pay with a card from the same vaults: `card_list` (title, last 4 digits, expiry, vault, item_id; never the
number or the code) and `card_fill {reason, item_id?, url?, amount?, submit?}`. Code: `server/cardfill.ts` (the fill),
the card parts of `server/sitelogins.ts` (`requestCard`, `activeCard`, `useCard`) and `server/loginflow.ts`
(`cardList`, `cardFill`), `parseCard` in `server/onepass.ts`. Tests: `server/cardfill.test.ts` (with a real Chrome
and a cross-origin payment iframe). Only in the server browser: card fields sit in payment iframes of another site,
which the extension in the person's own Chrome does not reach as targets of their own.

- Always on request: a card fills only from an on-request vault (a card in a free vault is listed but refused), and
  every fill needs an approval on the iPhone (Face ID) or the Mac (Touch ID). The approval shows the site, the card's
  title and last 4 digits, the task, the reason and the amount the agent named (`amount` is shown, not checked
  against the page), and whether Taskdesk presses the pay button (`submit`).
- One approval, one fill: an approved card waits 10 minutes for its fill; the first fill that types any card field
  uses it up (`endedBy: used`) and its secrets are gone. The next payment asks again. Card requests never join login
  requests (no bundling).
- On Approve the device opens the vault's token as for a login; Taskdesk reads exactly that card item (`op item get`,
  its last 4 must still be the ones of the request) and drops the token. Number, code, expiry, name and a billing
  ZIP/address (from an ADDRESS field or fields named so) stay in memory only until the fill.
- The fill (`fillCardTab`): the tab's top page must be https on the approved site (registrable domain). Every frame of
  the tab takes part when it is https and on that site or on the exact host of a payment processor's card-field iframe
  (`PROCESSORS`: js.stripe.com, assets.braintreegateway.com, checkoutshopper-*.adyen.com, api.recurly.com,
  js/frames.checkout.com, Square, Chargebee, Mollie, Spreedly, Worldpay, Paddle, Chargify, Authorize.net, CyberSource,
  PayPal; never a whole parent domain, since merchants have pages on subdomains of some processors); cross-origin iframes are their own targets (found by `parentId`) and get an
  isolated world there. Inside each frame the function checks its own address and the top page's
  (`location.ancestorOrigins`, all https, the top on the site, and every frame in between on the site or a processor: a third-party frame on the shop's page never gets the card; a checkout hosted by another company inside the shop opens as its own top page and is approved for its own site) again. Fields by `autocomplete` (cc-name, cc-number,
  cc-exp, cc-exp-month/-year, cc-csc, postal-code, address-line1, address-level2) and then by name/id/placeholder/
  data attributes (Stripe, Braintree, Adyen, Recurly); a field with any other `autocomplete` (tel, email, one-time-code)
  never gets card data, and a bare "number" counts only inside a processor's frame. MM/YY or MM/YYYY in one field, month and year as fields or
  selects. A field that formats its value away or takes only real typing gets the digits typed (`Input.insertText`).
  A billing address block (Stripe's Address Element and the like: `billing name`, a `country` select matched by code or
  name, an address search combobox) is filled the same way; address, ZIP, city and name that a combobox threw away are
  typed with the focus in the field itself, so a page's keyboard shortcuts (x.com) never see the keys.
  A field the form asks for that the item has no value for (no expiry date, no ZIP) is said plainly in the result
  (`lacking`: ask the person to add it in 1Password, or type it if they gave it), and pay is then never pressed. The
  result also says which device read the card live and when, and when the item was last changed in 1Password
  (`readNote`; the read carries the item's `updatedAt` as `changedAt`, not secret, also on the grant as
  `cardChangedAt`): an edit made later went to another copy of the card or was not saved. The expiry is found by its
  label first, in English and German (`expiryOfFields` in `vaultops.cjs`, the one reader for the SDK and the `op` path:
  expiry, valid until/thru, Ablaufdatum, gültig bis, Gültigkeitsdatum, verfällt; a text or date field a person added
  counts when its value reads as a month), then any other filled month-year field; never "valid from"/"gültig ab".
  The pay button only with `submit: true` on the approval; otherwise the agent checks the form and presses pay.
- Scrubbing, for 6 hours after a fill: the number's digits with any separators between them (4-4-4-4, Amex 4-6-5, …;
  `redactDigits`) in everything the browser sends agents, the security code wherever it is a whole JSON string
  (`redactShort`), and no request bodies (`postData`) at all for agents (the code goes form-encoded to the processor).
  The number and code fields are dots (`-webkit-text-security`) before the value is set, so screenshots do not show
  them. Retyping goes into the field's own frame, only after it reports the focus. What this does not stop: a script
  an agent puts into the page, or an agent that removes the dots over DevTools before a screenshot. Treat a card an
  agent may fill as one it could learn if it tried, and keep in on-request vaults only cards meant for agents.
- The index: the setup lists each vault's credit cards on the Mac with the person's own 1Password and sends only
  title, last 4 digits and expiry. To pick up new cards (or logins) later without new service accounts:

  ```bash
  node ~/.taskdesk/app/scripts/logins-setup.ts --reindex \
    --request "example.1password.eu:Agents (on request)"
  ```

  (the same `--free`/`--request` names as at the setup; `POST /api/site-logins/index`, the person only).

## Threat model (what this does and does not protect)

- What is shown is what is signed: a broken-into server writes every request, so neither device
  shows the server's description of it. The iPhone draws item releases and changes only from the text its Face ID
  signs; the Mac checks that signature, the vaults (name and account) and the items (id, title, site, last 4, and the
  item's live title before a change) against 1Password itself, and runs exactly the signed change. The Mac's own
  dialog is drawn from its own reads. What stays the server's word: the task title, the reason and a card's amount
  (shown, signed, but nobody can check them), and for on-request vaults everything except which vaults open: the
  device hands the whole token of each vault it names to the server (see "during an approval" below), so the sites
  and items shown for those cannot bound what a broken-into server reads with it. Both devices name those vaults from
  the sealed boxes themselves (a box opens only for its own purpose, person and vault slug, and a vault name must
  have that slug), so an approval for "Agents (on request)" cannot open "Private (on request)", and an approval cannot open a token the
  phone keeps for itself ("Sealed tokens" below).
- The agent never gets a password, a TOTP secret or code, or a token: not in tool results, events, logs or API
  responses. The page itself gets the values (that is what a login is), and the agent drives that page. So for 30
  minutes after a fill the browser's mux (`Redactor` in `cdpmux.ts`) replaces the password in everything it sends to
  agents (reading the field with evaluate, the sent form in the network panel: raw, JSON- and URL-encoded) and drops
  posted form bytes. In the person's own Chrome the extension bridge does the same with a `Redactor` of its own, for
  every frame to any agent client of that person (`chromebridge.ts`); the tunnel profile gets no fill at all. What this does not stop: a script the agent puts into the page that changes the value (e.g.
  base64) and sends it somewhere, or shows it on screen. Usernames are not scrubbed; one-time codes only where they
  stand as a whole value. On the computer, other ways an agent may have there are not scrubbed either: `cua_mac`
  (screenshots, Cua Driver's own browser tools) and `run_on_mac` while it runs without asking. Treat a login an
  agent may fill as one it could learn if it tried; the tiers decide which logins that is.
- Other people's messages: a person who may reply to a task (another admin) can make its agent use the owner's free
  logins and approvals of that task. Same as everything else such a person can do in that task.
- Anti-phishing: only into a tab whose host fits the item's host or its registrable domain (Public Suffix List, private suffixes included), checked on the server and again inside the page (the server passes the registrable domains along). A takeover of any subdomain of a site (a dangling DNS record) could receive that site's login. Accepted risk: on services that give each customer a subdomain of their own domain without a Public Suffix List entry (Okta, Auth0, Atlassian, Slack, Zendesk, SharePoint, Salesforce, WordPress, …), a login for `mycorp.okta.com` also fills on another customer's `attacker.okta.com`, and an approval for the site covers it. An agent led there by a page could hand the login to that tenant.
- Free vault: anyone who is root on the server, or the `taskdesk` service user, can read the free vault's token and
  so the whole free vault. Put only what agents may use freely there.
  Setting one up in the browser (Settings › Passwords) is the same as `logins-setup.ts --free`: only the person
  (never an agent: the `api` tool and requests from the server itself are refused) can add it, and the token is
  never sent back or logged.
- On-request vaults at rest: the server has only ciphertext. Root on the server cannot open it without the iPhone.
  After an approval it holds only the approved items' secrets, for 2 hours, in memory.
- On-request vaults during an approval: the phone hands the service-account token to the server for the seconds of
  the fetch. Someone who is root on the server at that moment could copy it and read that whole vault until the
  service account is revoked. Use `--expires-in` at setup and rotate the service accounts now and then; after a
  suspected break-in, delete them in 1Password (Developer → Service Accounts).
- The phone's key: the setup on the Mac checks it with the phone key the Mac trusts for the Mac guard
  (`~/.taskdesk/mac-guard.json`: the phone signed its logins key with it) and refuses an unsigned one when the Mac has
  a guard (`--trust-code` overrides, for a new iPhone). Without a guard the person compares the code (64 bits of the
  key's SHA-256) that the iPhone computes from its own key with the one the script shows. So a server that hands out
  its own key at setup is found out.
- The setup API takes no request that starts on the server itself (`fromThisMachine`): `tailscale serve` names the
  node's owner as the user of such a request, so any local user could otherwise act as that person. Since then the
  whole service refuses such requests in server mode (`identity.ts` `localRefused`, see SECURITY.md). Agents (the `api`
  tool) are refused too. A vault's tier changes only by removing it and setting it up again. Left open: someone who can run commands on the person's Mac (an agent through `run_on_mac` while it runs without asking and no Mac guard is paired) could remove a vault and set it up again as free; 1Password's own Touch ID prompt for `op service-account create` is the gate there.
- The Mac: a Mac approval needs the Mac's Secure Enclave and the person's finger (or the Mac's password). Neither the
  server nor an agent can approve: a made-up token fails `tokenHash`, and the key never leaves the Enclave. A server
  cannot add a Mac by itself: the iPhone must sign it and seal the tokens to it (Face ID), and only the key the
  pairing's one code covered.
  What is left: something that runs commands on the Mac as the person (an agent through `run_on_mac` while it runs
  without asking and no Mac guard is paired) can start the helper itself and show a Touch ID prompt with its own text;
  a finger on it would open the tokens for that program. Approve only a dialog that matches a request in Taskdesk (the
  app lists them, the iPhone too), and pair the Mac guard so agents run nothing on the Mac without an approval. Such
  a program cannot add another key: only a pairing that the person confirms on both screens names one.
  A deny from the Mac channel needs no proof (it only stops a request). The helper is a file of the person's own
  user (`~/.taskdesk/bin`), and nothing proves to the iPhone that the key it signs is in a Secure Enclave: a program
  that ran on the Mac before the pairing (or under a Mac guard grant) could swap the helper, so that the pairing
  covers its plain key, and later open tokens without Touch ID. That is why the Mac guard is required; pair only a
  Mac you trust, and Remove it (⇧D or the iPhone) or turn the guard off when in doubt. Remove closes the Mac's open dialogs and a dialog shown before
  approves nothing.
- Backups: a server backup that covers `/srv/taskdesk/secrets` holds the free tokens too (encrypted like the rest).
- Metadata: the server keeps the item titles and website hosts of each vault (usernames only for free vaults), so it
  can match a tab to an item before an approval.
- 1Password's limits: service accounts read about 1,000 times an hour on Families and 10,000 on Business; the free
  vault's list is read at most every 10 minutes, each fill reads one item.

## The iPhone and the Mac: companion or on their own

Each device works alone, and pairing only joins them:

- **Paired (companion mode, the default):** the vaults are set up on the Mac (`logins-setup.ts`, below). The iPhone
  needs no setup of its own: the Mac hands it a copy of each vault's read+write token by itself (`items-share`). The
  server lists in `items-config` the item and free vaults without a copy for the iPhone key it has (`phoneNeeds`); the
  Mac seals its own token to that key, but only to a key the iPhone it trusts signed (the Mac guard pairing,
  `trustedLoginsKey` in `macitemlogins.ts`), once per vault and key an hour. With its copies the iPhone does
  everything itself while the Mac is offline: approve fills, make changes (also in free vaults: the server's own
  token there only reads), and read a vault's list and send it (`POST /api/vault/logins/list`, "Read the lists from
  1Password", and right after each change it made). Requests show on both devices.
- **iPhone without a Mac:** Settings → Protected → Website logins → Set up, then **Add a vault**: paste a 1Password
  service-account token (1Password › Developer › Service accounts), the phone checks it with the SDK and shows the
  vault it reads (one service account per vault: a token that reads several vaults is refused, on the phone and on
  the server). "Needs approval": the token is stored only sealed to the phone's key (an item vault); "Fills at once":
  a second, read-only token goes to the server to fill without asking (a free vault), the first stays sealed to the
  phone for changes. Swipe a vault to remove it.
  (`POST /api/vault/logins/vault`, `/remove`.)
- **Mac without an iPhone:** `logins-setup.ts --item` and `--free` need no iPhone key; the Mac reads, changes and lists
  on its own, and approvals are Touch ID on the Mac (with the Mac guard on). Taskdesk's own vaults work there too once
  the computer is set up ("Devices", above).
- **Unpairing:** each device keeps what it holds and goes on alone.

The list both devices make is the same code (`listing` in `vaultops.cjs`): only new or changed items are read again;
each device keeps what it read (the Mac `~/.taskdesk/logins-seen.json`, the iPhone `logins-known.json` in its app
data; titles, sites, usernames, never a secret).

## Other password managers (Bitwarden, KeePassXC)

1Password is not required. Taskdesk reads a vault through one of several managers (`server/pwmanagers.ts`); the
tiers, approvals, sealing to the iPhone and the Mac, the fill and every check above are the same for each. Only how
a vault is read differs:

| Manager | Credential ("token") | A "vault" is | Read with |
| --- | --- | --- | --- |
| 1Password | a service-account token per vault (`ops_…`) | a vault | `op` (`server/onepass.ts`) |
| Bitwarden / Vaultwarden | the account's API key + master password (`bw_…`) | a folder, collection or organization | `bw` (`server/bitwarden.ts`, `scripts/install-bw.sh`) |
| KeePassXC | the path of a `.kdbx` on the server + its password, optional key file (`kpx_…`) | a group (`Agents`, `Agents/Deep`) | `keepassxc-cli` (`server/keepassxc.ts`) |

- A token names its manager (`bw_`/`kpx_` + base64url JSON, one line), so the token store, the sealing and the phone
  treat every token alike; the vault keeps `manager` in its config (missing = 1Password).
- Bitwarden and KeePass credentials read the whole account or file, not one vault. The scope is Taskdesk's filter:
  a manager never returns an item outside the folder/collection/group named at the setup, also when asked for by id.
  Give agents their own Bitwarden account (shared into one collection) or their own `.kdbx` when that matters.
- Each Bitwarden read runs `bw` in a fresh private folder in `/dev/shm` (wiped after), the API key and password only
  in its environment (never argv), the server must be https. Each KeePass read decrypts the file once with
  `keepassxc-cli export -f xml`, the password on stdin; the recycle bin and entry history are never used.
- Item vaults (one item per approval) and changes (`login_change`) stay 1Password only. Cards: Bitwarden yes,
  KeePassXC no.
- Setup in the browser: Settings › Passwords picks the manager (1Password, Bitwarden, KeePassXC) and takes a free vault's
  credential in hidden fields; the server makes the token from them (`fields` on `POST /api/site-logins/vault`) and never
  sends it back.
- Setup on the Mac: `scripts/logins-setup.ts` with `--manager bitwarden` or `--manager keepassxc` before the vaults it applies to
  (`--manager onepassword` switches back); it asks for the credential with hidden prompts. Bitwarden:
  `--free "vault.bitwarden.com:Agents"` (server and folder/collection). KeePassXC: `--free "/srv/kdbx/agents.kdbx:Agents"`
  (`--key-file` for a key file; an on-request KeePass vault is listed from a copy on the Mac, `--local-kdbx <path>`).
- Server: `install-server.sh` installs the pinned `bw` (`scripts/install-bw.sh`, SHA-256 checked) and `keepassxc-cli`
  from apt.

Tests: `server/pwmanagers.test.ts` (tokens, the parsers, a fake `bw` that fails on a secret in argv, a real `.kdbx`
through keepassxc-cli, the logins flow on a Bitwarden vault).

## Setup (once per person)

The quickest start, in the browser (no Mac, no Terminal): a free vault. In 1Password, make a read-only service account
for one vault (Developer → Service accounts → New, the vault with "Read items"; developer.1password.com/docs/service-accounts/get-started),
then in Taskdesk open Settings › Passwords, type the vault's name and paste the token into the hidden field. Taskdesk
checks that the token reads that vault (its list is the index), stores it like the setup script does (service-only
file), and never shows it again. The same rule as step 4 below: the token goes to the server in the clear over the
Tailscale HTTPS connection. On-request and item vaults (and payment cards) still need the phone or the Mac, below:
their tokens never reach the server in the clear.

1. On the server (done by `install-server.sh`): `sudo ./scripts/install-op.sh` puts the pinned 1Password CLI into
   `/usr/local/bin/op`.
2. In 1Password: the vaults exist (business: "Agents", "Agents (on request)"; Families: "Private (on request)" with
   the private logins agents may ask for). Service accounts must be allowed for the accounts (business:
   Developer → Service Accounts; on Families the same page, for the family organizer).
3. iPhone: Taskdesk → Settings → Protected → Website logins → **Set up** (Face ID). It makes the key and shows its
   code.
4. Mac (1Password app with Settings → Developer → "Integrate with 1Password CLI" on; `brew install 1password-cli`):

   ```bash
   node ~/.taskdesk/app/scripts/logins-setup.ts \
     --free "example.1password.eu:Agents" \
     --request "example.1password.eu:Agents (on request)" \
     --request "my.1password.eu:Private (on request)" \
     --expires-in 89d
   ```

   1Password asks for Touch ID. For each vault the script lists the items (titles and URLs), makes a read-only
   service account (`op service-account create … --vault "<vault>:read_items" --raw`), and sends the token straight to
   the server: in the clear over the Tailscale HTTPS connection for the free vault, sealed to the iPhone key for the
   others. The token is never printed. `--dry-run` only checks. If the account address is ambiguous (several
   accounts on my.1password.eu), use the account ID from `op account list`. Run it yourself in the Mac's Terminal
   (not through an agent).
5. Check: the iPhone lists the vaults under Website logins; an agent's `login_list` shows the items.

6. Approve on the Mac too: nothing extra. Pairing the iPhone with the Mac (Settings → Your Mac → Pair, one code)
   adds it, with one Face ID right after. No setup run is needed; later setup runs seal to the Mac too.

Again (rotate, a new iPhone): run step 4 again (a new iPhone first does step 3; "Use this iPhone" replaces the key).
Delete the old service accounts in 1Password.

## SMS codes

Some sites send a code by SMS (bank TANs, smsTAN sign-ins). iOS lets no app read SMS, so:

1. The agent makes the site send the SMS, then calls `sms_code {reason, from?, url?, submit?}`. Taskdesk opens a
   request for the task and the tab's site (`server/smscode.ts`) and pushes it to the iPhone (`open: vault`).
2. On the iPhone (Settings › Protected, or the push) the request shows the site, the purpose, the task and the code
   field. The code is already in it when the Shortcuts automation kept it; else iOS suggests it above the keyboard
   (`textContentType(.oneTimeCode)`). "Send with Face ID" posts it to `/api/vault/sms/<id>/approve` (phone listener only).
3. Taskdesk types it once into the code field of the task's tab (`loginfill.ts`, the tab's exact host, https only)
   and drops it. The agent never sees it. An approved code runs out after 5 minutes. A request waits for the person
   with no time limit, also across a restart (`<data>/sms-requests.json`, 0600: task, site, reason, never a code),
   until it is approved, denied, or its task is archived, deleted or handed over; a code approved before a restart is
   gone with it (memory only).

The automation (once per iPhone): Shortcuts › Automation › + › Message › Message Contains "Code" (one more each for
"TAN" and "Bestätigung") › Run Immediately › action "Keep SMS Code for Taskdesk" with Message = Shortcut Input ›
Content and Sender = Shortcut Input › Sender. The intent keeps only the code and the sender, 10 minutes, in this
device's Keychain (`SMSInbox`), and posts a local notification when an agent waits for a code. It sends nothing.
