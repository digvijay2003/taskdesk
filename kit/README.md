<p align="center">
  <img src="assets/logo.svg" width="120" alt="Dreamshift logo">
</p>

<h1 align="center">Dreamshift: your Claude setup</h1>

<p align="center">
  <strong>Your Claude setup, not your Claude account's.</strong><br>
  Connectors, skills, settings and sessions that stay put when you switch accounts.
</p>

<p align="center">
  <img alt="macOS" src="https://img.shields.io/badge/platform-macOS-111?logo=apple&logoColor=white">
  <img alt="Node 20+" src="https://img.shields.io/badge/node-%E2%89%A520-3c873a?logo=node.js&logoColor=white">
  <img alt="Works with Claude Code" src="https://img.shields.io/badge/works%20with-Claude%20Code-E07A4F">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-1F2A44">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-you-get">What you get</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="docs/connectors.md">Connectors</a> ·
  <a href="docs/accounts.md">Accounts</a> ·
  <a href="#faq">FAQ</a>
</p>

---

Log in to a different Claude account and your connectors are gone, the Code sidebar is empty, and your org's skills have disappeared. They all live in the claude.ai account, not on your machine.

**taskdesk moves them onto your Mac.** Connectors run on your own API keys or local logins, sessions are merged across every account, and skills are plain files. Log in with any account and everything is still there.

```console
$ taskdesk doctor
Version:   part of Dreamshift (~/.taskdesk/app/kit)
Updates:   The kit is part of Dreamshift now: it updates with Dreamshift (…)
Profiles:  myteam
Sync job:  loaded
Watcher:   loaded
Terminal:  you@example.com; 2 saved login(s)

Connectors
  google-work      ok   Dreamshift setup · Google login  (you@example.com)
  linear           ok   Dreamshift setup · key
  notion           ok   MCP Registry com.notion · browser login
  slack            ok   Dreamshift setup · key
```

## Quick start

```bash
gh repo clone dreamshiftdev/dreamshift ~/Source/taskdesk
```

```bash
~/Source/taskdesk/scripts/install.sh   # puts `taskdesk` on the PATH (~/.local/bin)
taskdesk setup
```

```bash
taskdesk add linear
```

You need macOS, [Node.js 20+](https://nodejs.org) and [Claude Code](https://code.claude.com). Both steps are safe to run again; after them, everything goes through `taskdesk`. If your `~/.claude/settings.json` or `~/.config/dreamshift/config.json` is not valid JSON (a trailing comma, a comment), setup leaves it as it is and tells you where: a broken `settings.json` skips the settings step, a broken `config.json` stops setup before it changes anything. Correct the file and run setup again. Teams pass their profile: `taskdesk setup --profile myteam`.

## What you get

<table>
<tr>
<td width="50%" valign="top">

### 🔌 Any connector, your keys

Search the **official MCP Registry** (about 97,000 servers), your team's registries and Dreamshift's own setups in one go. A service's own servers come first, the login method is detected for you, and where a registry entry falls short (Google, Microsoft, Slack's app manifest …) a Dreamshift setup does the sign-in or names the key page, on **your own key**.

```bash
taskdesk search notion
taskdesk add notion
```

Several accounts of one service side by side, each with its own login:

```bash
taskdesk add google --account work --email you@example.com
```

</td>
<td width="50%" valign="top">

### 🔁 Switch accounts in one step

Save each login once, then switch the terminal, **the desktop app and Claude in Chrome** with one command, without logging in again. In the desktop app, every session, archive entry and scheduled task is **merged across all your accounts** every 10 minutes.

```bash
taskdesk account add
taskdesk use 2
```

</td>
</tr>
<tr>
<td valign="top">

### 🔔 Limit watcher, you decide

When Claude hits a usage limit, a dialog offers your next saved account. **Nothing switches until you click.** For the desktop app the click opens a Terminal window that runs the switch, so you see each step (click *Quit anyway* if the app asks before quitting). Optional early warning at 98%: in the terminal via its status line (`taskdesk setup --usage`), in the desktop app via the coordinator's usage report. [More](docs/accounts.md#when-a-limit-is-hit)

</td>
<td valign="top">

### 🧩 Team profiles

Ship your team's skills, default connectors and shared rules (`CLAUDE.md`) as a profile in this repo. Profiles stack: team rules, company, personal. Personal things (writing style, answer language, agent host settings, accounts) stay in each person's own profile or local `~/.claude/CLAUDE.md`. A new teammate runs one command. [More](docs/profiles.md)

</td>
</tr>
<tr>
<td valign="top">

### 🔐 No keys on disk

Keys stay in the Keychain. Claude Code gets them only when it connects, so `~/.claude.json` never holds a secret.

</td>
<td valign="top">

### 🛟 Safe by default

The sync never deletes, backs up before each run and keeps the last 3 backups. Every account switch is checked, and the previous login is kept.

</td>
</tr>
<tr>
<td valign="top">

### 👋 Focus (optional)

When a session finishes or needs you (an approval, a question, a plan to approve) while you're in another app, the desktop app **comes to the front on exactly that session**. If you're already in Claude, nothing jumps. Off by default.

```bash
taskdesk setup --focus
```

</td>
<td valign="top">

### 🌙 Awake (optional)

While a session works, the Mac **stays awake, lid closed too**, and sleeps normally once all sessions are done (15 min grace, also after a usage-limit stop). A crashed, force-quit or restarted session no longer holds it awake: the background sync job notices within 10 minutes; a turn interrupted with Esc lets go after 45 minutes without activity. Needs one sudoers rule, `setup` prints it. Off by default.

```bash
taskdesk setup --awake
```

</td>
</tr>
<tr>
<td colspan="2" valign="top">

### 🧭 Coordinator (optional)

One session plans and delegates all work to parallel subagents, watches them for silent stops, and keeps a calm **local status page** at `status.localhost:5250` current. A **partner check** reads your team partner's Slack messages every 30 minutes and stays silent when nothing is new. A **handoff file** lets a new session or account continue after a usage limit with one prompt. After every agent, **`taskdesk leftovers`** finds the dev servers, containers and worktrees it left behind and stops only the orphaned ones ([more](docs/leftovers.md)). Off by default. [More](docs/coordinator.md)

```bash
taskdesk setup --coordinator
```

</td>
</tr>
<tr>
<td colspan="2" valign="top">

### 🔄 Same setup on every Mac

Merge a change to Dreamshift and **every teammate's Mac has it within minutes**: Dreamshift's own update brings the kit and runs setup again with that Mac's own choices. Personal things (accounts, keys, profiles, options) stay on each Mac. [More](docs/same-setup.md)

</td>
</tr>
</table>

## How it works

```mermaid
flowchart LR
  subgraph acct["claude.ai account · changes when you switch"]
    A1["Connectors"]
    A2["Org skills"]
    A3["Sidebar sessions"]
  end
  subgraph mac["Your Mac · stays"]
    K[("Keychain<br/>keys · saved logins")]
    KIT["taskdesk"]
    S["~/.claude<br/>skills · settings · transcripts"]
    D["Desktop app<br/>all account folders"]
  end
  K --> KIT
  KIT -- "MCP servers, keys at connect time" --> CC["Claude Code"]
  KIT -- "links profile skills" --> S
  KIT -- "merges every 10 min" --> D
  S --> CC
  D --> CC
  classDef dim fill:#f2f2f2,stroke:#c8c8c8,color:#999
  class A1,A2,A3 dim
```

| | Normally lives in | With taskdesk |
|---|---|---|
| Connectors | claude.ai account | Claude Code on your Mac; keys in the Keychain, OAuth logins in Claude Code's local store |
| Code sessions, archive, scheduled tasks | One folder per account and org | Merged across all of them |
| Org skills | claude.ai org | Files in `profiles/<team>/skills` |
| Document skills (docx, pdf, pptx, xlsx) | Account | Public `anthropics/skills` marketplace |
| Terminal login | One at a time | Saved per account, switch with `taskdesk use` |
| Desktop app login | One at a time | Saved per account on each switch, `taskdesk use` swaps it in |
| Claude in Chrome login | One per Chrome profile | Saved per profile and account on each switch, `taskdesk use` swaps it in |

Some things only exist in the account and stay there: claude.ai chats and projects, Artifacts, cloud sessions and routines, and Claude-only connectors such as Meetings or Claude Data.

## Commands

| Command | What it does |
|---|---|
| `taskdesk search <words> [--all]` | Find a connector: Dreamshift's setups, team files and registries, the official MCP Registry (`--all`: every hit) |
| `taskdesk sources add <url>` · `list` · `remove <url>` | Your team's own MCP Registry as a source |
| `taskdesk add <name\|url\|server.json>` | Connect it; a connector with a key asks for it, the rest log in via `/mcp` |
| `taskdesk add <name> --account <a> [--email e]` | One more account of the same service, as `<name>-<a>` |
| `taskdesk login <name>` | Log a connector in now and check it works |
| `taskdesk rename <old> <new>` | Rename a connector (e.g. to `notion-work`), keeping its login |
| `taskdesk list` · `remove <name>` · `apply` | Manage your connectors |
| `taskdesk secret set <NAME>` · `list` · `rm` · `import <file>` | Keys in the Keychain (GitHub needs none: `taskdesk github login`) |
| `taskdesk account add` · `accounts` · `use <account>` | Saved logins: terminal, desktop app, Claude in Chrome |
| `taskdesk chrome [use <account>]` · `chrome profiles <name…\|all>` | Which account Claude in Chrome uses per Chrome profile; switch only Chrome; which profiles `use` switches |
| `taskdesk switch` | Merge everything and restart the desktop app |
| `taskdesk sync [--apply]` | Merge sessions across accounts (dry run without `--apply`) |
| `taskdesk setup [--profile a,b] [--strict] [--focus] [--awake]` | Skills, connectors, settings, background jobs; the choices are kept per Mac, so a plain `setup` repeats them; `--focus` brings the desktop app to the front when a session needs you, `--awake` keeps the Mac awake while a session works (`--no-focus` / `--no-awake` turn them off) |
| `taskdesk setup --usage [--usage-threshold n]` | Terminal status line with the 5-hour and weekly usage (yours is kept in front); the watcher offers the switch at 98% (you click); `--no-usage` turns it off ([details](docs/accounts.md#early-warning-at-98-optional)) |
| `taskdesk setup --coordinator [--ste] [--coordinator-port n] [--coordinator-dir d]` | Coordinator skill (`/subagents`), status page and handoff file; `--no-coordinator` turns it off ([details](docs/coordinator.md)) |
| `taskdesk status [add\|done\|move\|clear\|set\|handoff]` | Read and change the status page without editing JSON |
| `taskdesk usage [report <label> <percent> <resetsAt>]` | The known 5-hour and weekly usage; `report` stores the desktop app's (the coordinator passes it on), so the watcher warns there too |
| `taskdesk plans --json` | The plan your own sign-ins are on, as their provider says it (Google, from the Antigravity sign-in); Dreamshift's Usage page counts its price |
| `taskdesk agents` | The subagents of this session; flags those that stopped without a report |
| `taskdesk partner [seen]` | The coordinator's partner check: whose Slack messages it reads every 30 minutes, the window since the last check, the session job ([details](docs/coordinator.md#partner-check)) |
| `taskdesk update` | Says how the kit updates: with Dreamshift ([details](docs/same-setup.md)) |
| `taskdesk leftovers [--clean] [--all]` | Dev servers, containers and worktrees that finished work left behind; dry run by default, `--clean` stops only the orphaned ones, by PID, `docker stop` and `git worktree remove` ([details](docs/leftovers.md)) |
| `taskdesk export-to <ssh host> --use-server` | The same setup on a Linux server (Dreamshift), and its connector gateway as the one owner of every key and login; this Mac then reaches its connectors through it; per person, keys only through ssh's stdin ([details](docs/server.md)) |
| `taskdesk use-server <host>` / `use-local` | This Mac's connectors through the server's gateway, or back on this Mac |
| `taskdesk memory sync [--dry-run]` | This Mac's Claude memory and the server's (the main copy) the same, both ways; the sync job runs it every 10 minutes; deletions only logged ([details](docs/server.md#memory-the-server-is-the-main-copy)) |
| `taskdesk doctor` | What is set up and what is missing, the version and whether it is up to date |

## Docs

- **[Connectors](docs/connectors.md):** our setups and where to get each key, Slack and HubSpot scopes, Google Workspace, several accounts per service, strict mode
- **[Accounts](docs/accounts.md):** saved logins, the desktop app, the limit watcher, what gets merged
- **[Profiles](docs/profiles.md):** bundle a team's skills, connectors, shared rules and hooks; team, company and personal layers; how a rule gets promoted
- **[Token budget](docs/token-budget.md):** continuous coding with fewer tokens and the same quality; compaction first (55% of a 400k window in the team profile), fresh sessions at natural boundaries (started by the coordinator itself only with `setup --rotate`, opt-in per person), MCP allowlist, model per subagent (Opus to build, Sonnet for judgment, Haiku for status and CI checks)
- **[Coordinator](docs/coordinator.md):** orchestrator skill, status page, handoff file, `status` and `agents`
- **[Leftovers](docs/leftovers.md):** find and stop the dev servers, containers and worktrees that finished agents left running
- **[Same setup on every Mac](docs/same-setup.md):** change → PR → merge → every Mac updates; what is shared and what stays personal, where rules go
- **[Server / Linux](docs/server.md):** `export-to`, the connector gateway (one owner per login, per person), `use-server` / `use-local`; keys in a 600 file store there; memory sync with the server as the main copy; the kit there as a git clone that pulls master

## FAQ

<details>
<summary><strong>Does it switch accounts automatically when I hit a limit?</strong></summary>
<br>

No, on purpose. The watcher shows a dialog and switches only when you click. Anthropic's terms forbid automated access and bypassing product restrictions, so the decision stays with you. If you regularly need more, extra usage or an API key for the terminal are the cleaner options.
</details>

<details>
<summary><strong>Where are my keys stored?</strong></summary>
<br>

In the macOS Keychain, under the services `taskdesk` (connector keys), `taskdesk-accounts` (saved terminal logins), `taskdesk-app` and `taskdesk-chrome` (the desktop app's and Claude in Chrome's logins per account) and `taskdesk-login-backup` (the login item before the last switch). Your connector list is in `~/.config/taskdesk/connectors.json` and holds no secrets.
</details>

<details>
<summary><strong>Does it change anything in my claude.ai account?</strong></summary>
<br>

No. It only touches your Mac: `~/.claude`, `~/.claude.json`, the desktop app's session folders, on a switch the claude.ai login of the app and of Chrome, two LaunchAgents (three with `--coordinator`) and the Keychain items above.
</details>

<details>
<summary><strong>What if something goes wrong?</strong></summary>
<br>

Before a sync run changes anything, it copies the session folders, `~/.claude.json` and the presets to `~/.claude/backups/claude-sync-<time>/`. `taskdesk doctor` shows the state; logs are in `~/Library/Logs/taskdesk-*.log`.
</details>

<details>
<summary><strong>Linux or Windows?</strong></summary>
<br>

The Mac setup (`setup`, account switching, the desktop app merge) is macOS-only: the Keychain, the desktop app paths and the LaunchAgents. A Linux server (Dreamshift) gets the same connectors, keys (in a 600 file store), skills and memory with `export-to` and runs the connector gateway; see [Server / Linux](docs/server.md). Windows: no.
</details>

## Contributing

The best help for connectors is upstream: publish a service's MCP server to the [official MCP Registry](https://registry.modelcontextprotocol.io), and Dreamshift lists it. A setup in [`connectors/`](connectors) (a plain MCP `server.json`) is only for what a registry entry cannot say; read [connectors/README.md](connectors/README.md) before you add one, try it with `taskdesk add <id>`, and open a pull request. The code is plain Node.js without dependencies: [`bin/taskdesk`](bin/taskdesk) and [`lib/`](lib).
