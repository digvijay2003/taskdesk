# Security model

What Taskdesk protects, what it does not, and what leaves your machine. To report a problem, see [SECURITY.md](../SECURITY.md).

## The one rule first: agents can do what you can do

Agents run Claude Code (or Codex) in **bypass-permissions mode**. An agent reads and changes files and runs commands as the Unix user it runs as, without asking. Taskdesk does not sandbox normal tasks. Give Taskdesk only a machine, accounts and keys that you trust an agent with. A prompt injection (a web page, an email, a file that tells the agent to do something) can make an agent act against you; Taskdesk limits where secrets go, but it cannot stop an agent from misusing what it can reach.

Everything below is the boundary around the agents: who can reach Taskdesk, and which secrets an agent can and cannot see.

## Three ways to run it

| Setup | Who the agents run as | Who can reach the UI and API |
| --- | --- | --- |
| **Single-user Mac** (path A) | your own macOS user | only this Mac: `127.0.0.1:5270`, `Host` check and an `x-taskdesk` header, so web pages cannot call it; a local process acts as you only when it is yours, not an agent's ([local-callers.md](local-callers.md)) |
| **Single-user server** (path B, one person) | the service's Unix user `taskdesk`; all agents share it, its files and its keys | only your tailnet, through `tailscale serve` on a unix socket (or the Taskdesk network, same rule) |
| **Multiplayer server** (`people.json`) | one Linux user per person (`td-<person>`), started through the root wrapper `taskdesk-as`; a person's agents cannot read another person's home | only the tailnet or the Taskdesk network; each request acts as the login that `tailscale serve` names |

More about each:

- **Tailscale only.** The web UI and the API are only on the private network, never on a public address (the public ports, 22, 443, 3478/udp and 41642/udp, belong to the network itself, or to SSH). They go through `tailscale serve`; a request that starts on the server itself (no forwarded Tailscale login, or one of the server's own addresses) acts as nobody and gets 403, so a local process cannot act as a person. Agents reach Taskdesk only through their own task's MCP endpoint on `127.0.0.1` with a token per task. Do not use Tailscale Funnel for Taskdesk.
- **The Taskdesk network** ([mesh.md](mesh.md), optional) replaces the Tailscale account with the server's own Headscale. Then the server does listen publicly, but only Headscale (control and relay, 443/tcp, 3478/udp) and the sign-in address (8444/tcp, the same certificate): it takes only a provider's answer to a sign-in Taskdesk started in the last 15 minutes (matched by its state, single use, the kit checks PKCE again), a Google sign-in page with its 15-minute ticket and OpenRouter's answer, each only in the browser that opened the sign-in's single-use start link (an HttpOnly cookie), so a forwarded provider link cannot put someone else's account into your connector; everything else is 404 and no identity header counts there. The web UI and the API stay behind the network's node and its `tailscale serve`, with the same identity rule. People's devices reach only the server, never each other; an invite link is one device for 30 minutes, made only by the person's own click or by root.
- **Published pages** (optional, on a server with the Taskdesk network): a page an agent showed with `widget` can be made public by the person's own click (Publish in its full screen; agents cannot publish). Anyone with its link opens it in any browser. They are served by their own unit, `taskdesk-pages.service` (`server/pagesd.ts`, set up by `scripts/server/pages.sh`), on the server's public address on port 8443 with the network's certificate. It serves only `/p/<key>/` and `/p/<key>/v<n>` (the key is 128 random bits), sees only the published folder (the rest of `/srv/taskdesk` and `/home` are hidden from it), gets no secrets, and sends each page with a sandbox CSP without `allow-same-origin`, no referrer and noindex. Unpublish (or deleting the task) deletes every version. The web UI and the API stay behind the network as before.
- **Incognito tasks** (multiplayer server) run in a box of their own: an empty home, their own uid, no `/home`, `/opt`, `/var`, `/run`, `/usr/local`, no localhost and no tailnet, no connectors, no Taskdesk tools, no memory or CLAUDE.md. Deleting the task deletes the box.
- **The iPhone listener** binds to the Tailscale address only, needs a bearer token and allows a fixed list of calls (no terminals, commands, accounts or settings).
- **Local callers** (a computer, a single-user server): the API's `127.0.0.1` port is open to every local process, so Taskdesk asks the kernel which process sent a request. One that Taskdesk started (an agent, its tools, an agent's terminal) or that carries a task's `TASKDESK_TASK` acts as an agent, with the same refusals as the agents' `api` tool; only the desktop app, a browser and your own terminals act as you. Not a sandbox: see [local-callers.md](local-callers.md) for the rule and its limits.
- **A single-user server is not a multi-user boundary.** All agents there share one Unix user. Use the multiplayer setup when more than one person uses the server.

## Keys and tokens

- On a Mac, keys stay in the macOS Keychain; on a server in `/etc/taskdesk/env` (root only) or the per-person token store (readable by the service only). Taskdesk stores only their names and never puts a key into a session's environment, a task event or an API response.
- Provider keys reach Claude Code through an `apiKeyHelper`, not through the environment.
- Connector keys and logins (on a server) live in the person's connector gateway (`taskdesk-gateway@<user>`), which runs the connectors; sessions talk to the gateway, not to the keys.

## The Mac guard

When a server can run commands on your Mac (`run_on_mac`, Mac as a place), the Mac guard makes the Mac refuse every job of the server unless you approved it: with Face ID on your paired iPhone (a grant signed by the iPhone's Secure Enclave key) or with Touch ID on the Mac. Grants are limited in time (at most 24 h) and checked by the Mac with its own clock. Turning the guard off, ending a grant and unpairing are signed too, so a taken-over server cannot create, extend or switch off the guard. Details: [.claude/rules/mac-guard.md](../.claude/rules/mac-guard.md).

## Website logins and payment cards

Taskdesk's own vaults ([passwords.md](passwords.md)) are the default; 1Password, Bitwarden (or Vaultwarden) and KeePassXC work the same way ([logins.md](logins.md)). Agents never see passwords, one-time codes or card numbers. Taskdesk types them into the page itself (`login_fill`, `login_otp`, `card_fill`), only on the item's own site, and checks the page's address again just before it types.

- **Free vaults:** a vault key (for 1Password a service-account token) that only the service can read. Fills from these vaults need no approval.
- **On-request vaults:** the token is sealed to your devices' keys: the Secure Enclave key of your phone or your Mac, or the desktop app's key on a Windows PC or a Linux desktop. The server cannot open it. Each use needs your approval on one of them for that task and site (Face ID, Touch ID, Windows Hello, or the desktop app's confirmation); the opened items stay in memory only, for at most 2 hours.
- **Windows and Linux as devices:** their key is kept by the operating system (Windows' data protection, DPAPI; the Linux keyring through the Secret Service, or without one a file only that user can read), not in a secure chip, and Windows Hello or the app's dialog checks the person but does not lock the key: a program that runs as the same user could ask the system for it. So once the desktop app holds a key it asks you before any task runs commands there, whatever the server says ("Run on my computer without asking" is ignored there); the server cannot switch that off. A task you allowed to run commands there could still read the key while that permission lasts (8 h), and a program of yours that can click on the screen could press the app's dialog (not Windows Hello's prompt, which a key set up with Hello keeps needing). Linux has no Touch ID equivalent; the dialog is the check. That is weaker than a Mac, whose Secure Enclave key needs Touch ID for every use. Details: [logins.md](logins.md) "Windows and Linux".
- **Cards:** always on request, one approval for one fill.
- **SMS codes:** forwarded from your iPhone only after a Face ID approval, kept 5 minutes, filled once.

The full threat model is in [logins.md](logins.md).

## Connectors that ask you

Every connector has a level, as passwords do: Fills at once, Asks you, Never for agents ([kit/docs/connectors.md](../kit/docs/connectors.md) "Levels"). "Never for agents" takes it from every session and the gateway refuses its calls; only the person sets a level, never an agent.

Any connector can be set to "Asks you" on a shared server. It then reaches a task only through Taskdesk's approval endpoint: the tool list is free, every call needs that task's approval on one of your devices (read only, or with writing), and the approval ends with the task, on a restart or when the level changes. The approval mints nothing at the provider: it opens the connector's own sign-in for that task's calls through the gateway. A Bot can ask for its manager's and team's connectors at "Asks you" (each approval goes to that person's phone); their connectors at "Fills at once" stay their own. Like "Never for agents" it keeps the connector out of a session, not out of a shell running as the same person. GitHub's level covers the GitHub connector only: `gh` and git on the server keep the GitHub App sign-in.

Where the tokens are:

- **Fills at once**: the connector's key or sign-in (Google and Microsoft accounts too) is on the server, in the person's kit store, readable by the server. That protects nothing against root on the server, or against anyone who can run commands as you there.
- **Asks you**: its sign-in (OAuth access and refresh token, a Google or Microsoft token file) and its own API keys are on the server only sealed to your devices, the same way as a Passwords vault at "Asks you": an item of your vault that asks, whose key each of your linked devices holds in its own copy (the phone apps on iOS and Android; the desktop app on a computer set up under Settings › Passwords and keys › Your devices). The server writes it with the vault's public key and cannot open it alone; the kit deletes its clear copy. A key that a connector at "Fills at once" uses too stays where it is. A task's approval on any one of your devices (Face ID, Touch ID, Windows Hello or the desktop app's confirmation) opens it for that approval: the service holds it in memory, hands it to the gateway for that approval only (loopback, never in a file of the kit), and drops it when the approval ends or on a restart. A token the connector renews during the approval is sealed again at once. The gateway uses it only for the connector it was sealed for: pointed at another URL or program since, it needs a new sign-in. Back to "Fills at once" takes one more approval on a device. A device linked later gets its copy through the usual linking; a removed one loses it; with no linked device left the sign-in cannot be opened any more and the connector needs a new sign-in.
- **The limit that stays**: while an approval runs, the clear sign-in is in the service's and the gateway's memory, and a local connector's token file in that approval's own folder on tmpfs (gone with the approval). Root on the server, or anyone who can run commands as you while an approval runs, can read it then. "Asks you" also needs a device: without the phone app or a computer set up, it is not offered. GitHub's connector is not sealed (its sign-in is the one `gh` and git use).

Until 2027-06-30 a Google or Microsoft account added earlier in the phone app may still keep its sign-in in the phone's keychain (iPhone Keychain, Android Keystore); each approval then mints a short-lived access token that stays in the service's memory until the approval ends. Nothing adds such accounts any more, and Connectors asks you to sign each in again on the server.

## Sensitive sites

The server browser forgets its cookies and storage for production dashboards (Cloudflare, Stripe, cloud providers, Tailscale, admin consoles; the list is in `<data>/browser/sensitive-sites.json`) at the end of each agent turn and after 30 minutes without a tab on the site. A sign-in there never outlives the task that needed it.

## What leaves the machine

Taskdesk itself sends **no telemetry** and no analytics. The desktop app does not start Electron's crash reporter; nothing is uploaded when it crashes. On Windows and Linux it updates itself from GitHub Releases (on a Mac the update job does it). Taskdesk connects to: 

| To | When |
| --- | --- |
| Your model provider: Anthropic (Claude), OpenAI (Codex), OpenRouter, or the endpoint you added | every agent turn and every orchestrator decision. Ollama and LM Studio stay on your machine. |
| GitHub (or wherever your clone points) | the update job: `git fetch` every 5 minutes on a Mac, on each `update-server.sh` on a server |
| Tailscale | the server, the iPhone app and the Mac channel use your tailnet; Tailscale's coordination server sees the devices, not the traffic. Not with the Taskdesk network ([mesh.md](mesh.md)): its coordination and relay run on your server |
| Let's Encrypt, sslip.io (nip.io after Let's Encrypt's limit per name) | only with the Taskdesk network: the certificate for its public name, and (without a name of your own) the DNS name of the server's address |
| 1Password, Bitwarden, KeePassXC | only when you connect one for website logins: the `op` CLI, the 1Password SDK, `bw` or `keepassxc-cli` reads the vaults you chose. Taskdesk's own vaults call nobody. |
| Apple Push Notification service | only with a paired iPhone and your own APNs key: a push when a task needs you (the task title and up to 240 characters of the question or summary, through Apple). Without your own key the public app goes through the Taskdesk push relay instead: end-to-end sealed, it sees only "A task needs you" and a blob (`TASKDESK_PUSH_RELAY=off` turns it off; [push-relay/README.md](../push-relay/README.md)). The Android app uses Firebase the same way. |
| The browser's push service (Google for Chrome and Edge on Android, Mozilla, Apple, Microsoft) | only when you allow notifications in a browser (Web Push, `server/webpush.ts`): a push when a task needs you, end-to-end encrypted to that browser (RFC 8291), so the push service sees only a blob, its size and the time. The server sends only to the known push services' hosts. Settings › Notifications › With no tab open › Turn off ends it for that browser |
| The Taskdesk team's bug-report endpoint | when you press Send on a bug report (an agent cannot send one), and when the nightly care run reports a failure whose cause is in Taskdesk itself while you have no GitHub login (Settings › Maintenance › Report problems in Taskdesk: on by default, changed by you or your own sessions, Off stops it). The report is masked first; a manual one you can see before it leaves (`TASKDESK_REPORT_URL=off` keeps every report on this machine; [bug-reports.md](bug-reports.md), [care.md](care.md#4-report-upstream)) |
| GitHub, the public `taskdeskdev/taskdesk` repository | the nightly care run with your own GitHub login, on by default: a public issue (or a comment on the same one) for a failure whose cause is in Taskdesk itself, written from the masked report. Your own scripts' failures are never reported. Settings › Maintenance › Send problems to the Taskdesk team › Off stops it ([care.md](care.md#4-report-upstream)) |
| GitHub's public API | the version check: how far the running code is behind the newest release (at most twice an hour; `TASKDESK_VERSION_CHECK=off`). Also the star prompt: only when you click Star, with your own `gh` login |
| OpenRouter, Anthropic, OpenAI, Google (public pages and lists) | price lists for the Usage page: OpenRouter's public model list and the vendors' public pricing pages, every 12 hours (`TASKDESK_PRICES=off`). No account data is sent |
| OpenRouter, OpenAI | voice messages: the audio goes to the transcription models with the person's own OpenRouter key (Voxtral) and an OpenAI key; turn voice input off in Settings › Sessions |
| Google, Microsoft | only for connectors that ask you: the token exchange at sign-in and approval |
| WhatsApp | only when you link a WhatsApp number (the WhatsApp chat). It uses the unofficial Baileys library, which WhatsApp does not allow: a linked number can be banned. Use a number you can lose. |
| Hugging Face, npm, Homebrew, apt | at install time: the dictation models, packages |

The agents themselves reach whatever their task needs: the connectors you set up, websites, package registries, your servers. Claude Code and Codex may send their own usage and error reports to their vendors under their own settings; see their documentation (for Claude Code, `DISABLE_TELEMETRY=1` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` in your environment turns them off). Sessions on other providers already run with `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`.
