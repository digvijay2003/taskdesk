# Server mode and a local install: what works where

Taskdesk runs on the Mac (default) or on a Linux server (`TASKDESK_MODE=server`, SETUP.md "Server"). This table lists
every feature and how it behaves in server mode. "Before" is the state of the first server-mode commits; "Now" is
after the parity work. Mac-only items are hidden in server mode, with no dead buttons.

| Area | Feature | Before | Now (server mode) |
|---|---|---|---|
| Tasks | Task list, tabs (Needs you, Working, Archive) and the Later and Scheduled pages, search, chat, question and done cards, reply, remind, archive, undo, stop, resume | works | works |
| Tasks | Orchestrator (continue / answer / escalate), workflows and reminders (Taskdesk's own clock), service restart resumes working tasks | works | works |
| Tasks | Worktrees (agents make their own `git worktree` for big changes) | works | works |
| Tasks | Usage limit | task waits | the account is limited until its reset; new sessions and the waiting tasks move to the next account (auto-switch) |
| Accounts | ⇧A Claude accounts | one "server token", no switch | several accounts (`TASKDESK_ACCOUNT_<LABEL>_TOKEN`), usage from rate-limit events, switch, auto-switch, rejected tokens marked |
| Accounts | Other providers (OpenRouter, Codex, Ollama, LM Studio, endpoints) | works; texts said Keychain | works; keys as `TASKDESK_SECRET_<NAME>` in `/etc/taskdesk/env`, texts say so |
| Accounts | Other providers on a shared server and on other places | refused | the Claude Code providers (OpenRouter, Ollama, LM Studio, endpoints) run as the task's owner with the owner's key, and on SSH places and the person's Mac with the key as a session secret (`portableSession`, a guard `apiKeyHelper` so the machine's own Claude login is never sent elsewhere). Codex and Antigravity run as the task's owner too (Codex through `server/codexas.ts` and the wrapper's `codex` mode, their own key or ChatGPT sign-in). Refused with a clear message: Codex and Antigravity on other places, a server on `127.0.0.1` (Ollama, LM Studio, a local proxy) on another place; "Auto" keeps those tasks here |
| Accounts | No Claude account at all | the tour and new tasks expected Claude | `/api/setup` `models` (ready when one provider is), new tasks start on the default or the first set-up provider, small decisions and the retro use the task's or default provider |
| Accounts | Codex sign-in with ChatGPT | broken (browser callback on the server's localhost) | `codex login --device-auth` (a code to type on any device) |
| Connectors | ⇧M connectors per folder, MCP proxy for local connectors | works; tooltips said "this Mac" | works, texts name the server |
| Connectors | Sign in to a connector (OAuth) | missing (no browser on the server) | ⇧M → "Open Claude Code on this server" → `/mcp` → Authenticate; the localhost address the browser ends on is pasted into ⇧M and Taskdesk opens it on the server |
| Connectors | Adding connectors | taskdesk (Mac) | the Connectors page (⇧L: the catalog's Connect buttons, or `taskdesk add <name>` in a Taskdesk terminal); never `claude mcp add` |
| Places | ⇧P places, auto place, remote places over SSH | works; texts said "this Mac", the server's free memory came from `os.freemem()` | texts name the server, free memory from `/proc/meminfo` (MemAvailable), remote places get the active account's token |
| Places | Agent note on a remote place | said "not on the Mac … Chrome on the Mac" | server variant |
| Sidebar | CPU / RAM / disk line, other hosts, "Let an agent free up" | works (`/proc`) | works; the fix prompt has server caches (no Library, brew, Xcode) |
| Browser | A browser with saved sign-ins for agents | missing (headless Chromium only, no logins) | the server browser: Chrome per profile as part of the service, saved profile, agents get `browser` (chrome-devtools-mcp) over a loopback endpoint with a token; no debugging port; restarts after a crash |
| Browser | Watching and helping the agents' browser | missing | ⇧B live view: click, type, scroll, address bar, tabs, Paste box for keys (agents pause), Fit for the phone, a bar when an agent is active; question cards with a sign-in URL open it |
| Browser | A password manager in the browser | missing (Chrome no longer loads extensions from the command line) | website logins from the person's password manager (Taskdesk's own vaults, 1Password, Bitwarden (or Vaultwarden) or KeePassXC): Taskdesk types them into the agent's tab (`login_fill`, `login_otp`; approvals on the iPhone or the Mac; docs/logins.md). No extension in the server browser (Proton Pass was removed on 28.11.2026) |
| Browser | Passkeys (Touch ID, iCloud Keychain, the iPhone) | missing (Chrome's own passkey dialog never showed in the live view: "Sign in with passkey" hung) | a site's passkey request in the server browser goes over the Mac channel to the Taskdesk Chrome on the Mac, which makes the same request for the same site: macOS shows its passkey sheet, the answer goes back to the page (`passkey.ts`, `passkeyrelay.ts`). A Taskdesk Chrome opened only for the request quits afterwards (a running one would get every link the person clicks on the Mac). Passkey autofill stays in the browser. Without a connected Mac the page gets "not allowed" and the live view says why. `TASKDESK_BROWSER_PASSKEYS=off` turns it off |
| Browser | Logins the server cannot do (passkeys, Touch ID) | missing | desktop app ⇧B: a separate Taskdesk Chrome profile, "Send login to server" copies one site's cookies and local storage (account/mail logins refused) |
| Browser | Agents on the server using the Mac's browser | missing | optional: "Share with the server" (SSH reverse tunnel to a Unix socket, off by default, ends after 2 h); agents get `browser_mac` while it runs |
| Panel | Details panel | showed "Claude in Chrome off" | Chrome row hidden |
| Terminal | Terminal in the task folder | works | works |
| Terminal | "Open in Claude Code" (the task's session in a terminal), `claude` in a terminal | broken (no Claude login in terminals) | terminals get the active account's token |
| Notifications | Title count of Needs you | works | works |
| Notifications | System notification when a task needs you | missing (the desktop app has none either) | browser notifications (⌘K → "Browser notifications: on"; HTTPS through the Taskdesk network or `tailscale serve`) |
| Phone app | Phone app, iPhone and Android (listener on the Taskdesk network or the Tailscale address, token) | works | works |
| Phone app | Pairing | Mac-only script (Swift QR image) | web UI: `⇧I` / ⌘K "Connect phone" (Settings › Phone app) shows the person's own QR code (`GET /api/mobile/pair`), no SSH; or `sudo -u taskdesk -H …/scripts/mobile-pair.sh` prints it in the terminal (qrencode) |
| Phone | Dictation and voice messages from the phone app (the server transcribes) | same | Apple Speech on the phone by default; on the server a cloud key or a local model that fits (`WITH_DICTATION=1` builds whisper.cpp) |
| Onboarding | Welcome tour | server variant | texts for several accounts and headless browsers |
| Settings | Settings, demo mode (`TASKDESK_DEMO=1`) | works; demo showed Chrome | works; demo follows the server's capabilities |
| Logs | Service log | `journalctl -u taskdesk` | same; `doctor-server.sh` checks the service |
| Updates | Update | git pull + install-server.sh by hand | `sudo ./scripts/update-server.sh` (pull the trunk, install; restart only when server code changed); the open web UI reloads on the new build |
| Health | `doctor-server.sh` | tools, secrets set, service, guards | also tries every Claude token with one tiny `claude -p` call and checks the service sees each account; checks the server browser (running, sandbox, no TCP port, 0600 socket and configs, listeners on loopback/Tailscale only) |

## Mac-only by nature

| Feature | Why | On a server |
|---|---|---|
| macOS Keychain | no Keychain on Linux | `/etc/taskdesk/env` (root only): `TASKDESK_ACCOUNT_*`, `TASKDESK_SECRET_*`; the kit runs there too (`/opt/taskdesk/kit`, a gateway per person, `kit/docs/server.md`) |
| Claude in Chrome, the chrome-devtools relay | they drive the person's own Chrome next to the app | the server browser (⇧B) with its own sign-ins; headless Chromium for screenshots and videos; the menu items are hidden |
| Chrome switch in ⇧A | switches Claude in Chrome's login | hidden |
| Keep awake (⇧W) | a server does not sleep | hidden |
| The desktop app: window, app menu, artifact preview pane with a Chrome sign-in, fn dictation | desktop app shell (the web UI in a browser has none of it) | the web UI in a browser; artifacts open in a new tab |
| Cua Driver (desktop apps) | needs the person's screen | not on the server itself; on the person's paired computer: `cua_mac` (Mac) or `cua_pc` (Windows PC, Linux desktop with the driver), while "without asking" is on |
