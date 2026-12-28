[← README](../README.md)

# Token budget: continuous coding with little loss of quality

This page is for a setup with one long coordinator session (`/subagents`) that runs all day and hands the work to subagents. It covers why such a session gets expensive, what helps (ranked), what the kit now does by itself, and what is not cut.

A measured example (one coordinator session): 320k of a 400k auto-compact window in use. Messages 239k, MCP tool definitions 24k, system tools 21k, skills 10k, MCP server instructions 7k. The biggest waste found was a download monitor that reported every 1%, each report a full turn.

## Principles

1. **Every turn re-sends the whole context.** Claude Code sends the full conversation with every request. Prompt caching re-reads the unchanged prefix at the cached token rate, but it still counts: "a one-line question in a session that has been open all day still draws usage for the whole conversation" ([costs](https://code.claude.com/docs/en/costs#why-usage-climbs-in-a-long-session)). So a turn costs roughly the size of the context, not the size of the message.
2. **Notifications are turns.** A background task or monitor notification starts a new turn with the full context, like a user message. 100 progress events on a 300k context are 100 × 300k cached tokens read.
3. **Cache misses re-process everything.** After a pause longer than the cache lifetime (five minutes, or one hour for the main conversation on a subscription within plan usage), a model switch, or a mid-session MCP or tool change, the next request re-reads the full context uncached ([prompt caching](https://code.claude.com/docs/en/prompt-caching)). Pick the model and effort at the start; do not toggle them mid-task.
4. **A small, fresh context is cheaper and better.** Anthropic's context engineering guide treats context as "a finite resource with diminishing marginal returns" (the attention budget): more tokens leave less attention for the ones that matter ([Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Saving tokens and keeping quality point the same way here.
5. **Subagents cost tokens but keep the main context small.** Each subagent works in a clean window and returns a short summary (Anthropic: "often 1,000-2,000 tokens"). Multi-agent work uses many more tokens overall (Anthropic measured about 15× a chat, [multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)). It is worth it for parallel or large work, and the model per subagent is where the savings are.
6. **Compaction keeps running work; a fresh session does not.** Background commands and background subagents keep running across a compaction, and Claude Code reminds Claude which ones still run ([what survives compaction](https://code.claude.com/docs/en/context-window#what-survives-compaction)). A new session does not get the notifications of agents the old one started. Compaction is lossy, though: the summary drops details.

## Compaction or a fresh session

| | Compaction | Fresh session |
|---|---|---|
| Running agents, monitors, background tasks | Keep running, their notifications still arrive | Lost to the new session (they report to the old one) |
| Tool and session state (open tasks, permissions, loaded skills) | Kept or re-injected | Starts empty |
| What Claude remembers | A summary: lossy, details can drop | Only what the handoff file and the status page say |
| Cost | One summarization request (cheap while the cache is warm), then a short context | Nothing to summarize; the new session starts small |
| Quality afterwards | Good if the summary kept the right things | Best: clean context, durable state from files |

So: **compaction first, a fresh session at a natural boundary** (the coordinator starts it by itself only for people who opt in, see `rotate` below). The handoff file and the status page are the durable state that makes both safe: the `pre-compact` hook snapshots the status and tells the summary what to keep; the fresh session starts from the handoff file.

## Measures, ranked

Effects are estimates for this setup. "Quality" is the effect on the result, not on speed.

| # | Measure | Tokens | Quality | Where |
|---|---|---|---|---|
| 1 | Monitors and notifications report milestones only (25/50/75/done, CI result, agent done), never per-percent or per-line | High: removes most idle turns on a long context | None | Team rule, coordinator skill |
| 2 | Earlier auto-compaction (55% of a 400k auto-compact window, so about 220k) with compact instructions and a status snapshot before each compaction | High: the context stays at half the window | Neutral to better (less context rot), as long as the summary keeps the running work | Team profile: `autoCompact`, `pre-compact` hook, "Compact instructions" in the team rules |
| 3 | Fresh coordinator session at a natural boundary (after a merge round or a release, when nothing it started still runs) | High: back to a few k tokens | Better (clean context); the handoff file carries the state | `status-reminder` hook, `taskdesk handoff --brief`, coordinator skill; automatic only with `rotate` (opt-in per person) |
| 4 | Model per subagent, stated in every Agent call: Opus (default effort) for implementation, design, security reviews, hard debugging; Sonnet for everything else that needs judgment (read-only searches, mechanical edits, simple verification, small reviews); Haiku only for pure status and CI checks (read a state and report it, no judgment) | Medium to high: most subagent calls are the cheap kind | None when the split is kept; Anthropic's own advice is to use Sonnet for most work and reserve Opus for hard reasoning ([costs](https://code.claude.com/docs/en/costs#choose-the-right-model)) | Team rule, coordinator skill |
| 5 | Only the MCP servers the coordinator needs (a coordinator preset) | Medium: every server adds its tool names and instructions to every turn | None for the coordinator; other work on that Mac needs the full set back (see below) | Profile `mcp.only` |
| 6 | Short replies: status as one table, no recap of what the user can see, one or two lines per notification | Low to medium: output and the context it adds | None | Team rule |
| 7 | Small CLAUDE.md, imports and MEMORY.md (under 200 lines / 25 KB each; workflows into skills, which load on demand) | Low to medium: these load in every turn | None | `taskdesk doctor` warns |
| 8 | Prefer CLI tools (`gh`, `cf`) over MCP servers where both exist | Low | None | Habit; the [costs page](https://code.claude.com/docs/en/costs#reduce-mcp-server-overhead) recommends it |

## What is not cut

- **Opus at the default effort** for implementation, design, security reviews and hard fixes. A cheaper model that gets a design or a security review wrong costs more than it saves.
- **Verification.** Live tests, CI, the independent review of sensitive changes, the leftover check after a merge round. Never skip them to save tokens.
- **Parallel subagents** for independent work. They cost tokens but keep the coordinator small and the work fast.
- **The handoff file and the status page.** They are what makes compaction and rotation safe.

## What the kit does

### Team profile (`profiles/team`)

- `autoCompact: { "pct": 55, "window": 400000 }`: setup writes `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=55` into the `env` block of `~/.claude/settings.json` and `autoCompactWindow: 400000`. Claude Code then compacts at 55% of a 400k window (about 220k) instead of near its end. Without the window, Opus with its native 1M window would compact only at about 550k. A value you set by hand stays, and a per-model window from `/autocompact` still wins.
- Hook `pre-compact` (PreCompact): before each compaction of a coordinator session it writes `STATUS-snapshot-<time>.json` to the local coordinator folder, `<state>/snapshots` (default `~/.config/taskdesk/coordinator/snapshots`; the last 10 stay). The snapshot holds session and agent ids, so it stays local: never inside a git work tree (if the state folder is in one, `~/.config/taskdesk/snapshots` or `~/.cache/taskdesk/snapshots` instead), git-ignored in this repo, and nothing in the kit commits or pushes it. It and prints compact instructions, which Claude Code uses for the summary: running agents and tasks with ids and expected results, open PRs, today's decisions, open questions, the handoff file and the snapshot.
- Hook `status-reminder` (Stop, UserPromptSubmit), now also for the context: it reads the latest context size of the session from its transcript and compares it with the auto-compact window. From 50% on (one step below the 55% compaction; `taskdesk setup --context-threshold`), once per 10% step. What it says depends on **rotation, which is opt-in per person** (off by default):
  - **Rotation on, nothing this session started still runs** (no subagent, no background task or monitor): it tells the coordinator to rotate: refresh the handoff file and the status page, start a fresh coordinator session itself with `taskdesk handoff --brief` (desktop app: `start_session`; terminal: `taskdesk handoff --brief --open`), tell the user in one line with the link, then stop in the old session.
  - **Rotation on, something still runs**: no rotation. Compaction keeps that work; the next boundary is the moment to rotate.
  - **Rotation off**: at a natural boundary one short note on the next prompt (never an extra turn on Stop): do not start a session yourself, keep the handoff file current, and at most tell the user that a fresh session would be cheaper now. Nothing while work still runs.

  Turn it on with `"rotate": true` in a personal profile or `taskdesk setup --rotate` on one Mac; `--no-rotate` turns it off again and wins over the profiles. Same account always: this never switches accounts. An account switch stays a click in the limit dialog.
- Rules in `profiles/team/CLAUDE.md` (Token budget, Compact instructions) and in the coordinator skill.

### `taskdesk handoff --brief`

Prints the first message for a fresh coordinator session, the same text every time: coordinator mode, the handoff file, `taskdesk status`, `taskdesk agents`, the working folder and the repos from the status page. `--command` prints it as one shell line (`cd … && claude '…'`). On macOS, `--open` runs that command in a new Terminal window. On other platforms, `--open` prints the command with instructions to run it manually and exits with an error.

### A coordinator preset

A profile with only an `mcp.only` list, e.g. `coordinator` in a private profile folder:

```json
{ "description": "Mac that mainly runs the coordinator", "connectors": [], "mcp": { "only": ["github", "github-*", "linear", "slack", "slack-*", "google-work", "claude-in-chrome"] } }
```

```bash
taskdesk setup --profile team,acme,alice,coordinator
```

A separate opt-in on purpose: it applies to the whole Mac, and a Mac that also runs other sessions (another company, Sentry) needs their servers. Nothing applies it implicitly; it is never part of the team profile.

This one keeps only `github*`, `linear`, `slack*`, `google-work` and Claude in Chrome on; every other MCP server registered in `~/.claude.json` is denied by name (`deniedMcpServers` in `~/.claude/settings.json`). Names you denied yourself, and strict mode's list, stay. It applies to the whole Mac, from the next session on (Claude Code keeps a session's tool list from its first request). Back to all servers: run setup without the preset, e.g. `taskdesk setup --profile team,acme,alice`.

Not covered: claude.ai connectors (strict mode turns those off), plugin MCP servers (disable the plugin) and Claude Code's built-in tools.

### `taskdesk doctor`, "Token budget"

CLAUDE.md with its imports (`@path` anywhere in the text, as Claude Code reads them, none in code) and MEMORY.md (lines, KB, a warning above 200 lines / 25 KB), the MCP servers on and off, whether `status-reminder` and `pre-compact` are on, the auto-compact setting, and a check of the last sessions: a session that went more than 10 points past the threshold without compacting is listed, because the override was probably ignored there.

### Settings

| Key (config.json) | Flag | Default | What |
|---|---|---|---|
| `contextThreshold` | `--context-threshold <pct>` | 50 | Share of the auto-compact window at which the rotation check starts |
| `contextWindow` | `--context-window <tokens>` | the auto-compact window Claude Code uses | Overrides the window for the kit's own checks |
| `rotate` | `--rotate` / `--no-rotate` | off (on when an active profile has `"rotate": true`) | Whether the coordinator starts a fresh session by itself at a natural boundary |

The kit reads the window the way Claude Code applies it ([model-config, "Set the auto-compact window"](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window)): `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, then the per-model `modelSettings.<model>.autoCompactWindow` (what `/autocompact 400k` writes), then `autoCompactWindow`, else the model's own window (1M for Opus 4.7 and later, Sonnet 5 and later, Haiku 5.5, Fable; 200k otherwise), capped at the model's window.

## Known limits

- Whether the desktop app honours the override and the window is still open: `doctor` lists sessions that went more than 10 points past the threshold without compacting. Please report what it shows after a day on the team profile.
- `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` can only lower the threshold, and it applies only in sessions that compact before the model's context limit ([env-vars](https://code.claude.com/docs/en/env-vars)).
- Public bug reports (not verified here) say it is ignored in some setups: in the `env` block of settings.json, in remote or bridge-attached sessions such as the desktop app, and above the default threshold. That is why `doctor` checks real sessions.
- The rotation check sees subagents and background tasks of the session from its transcript. A task started by other means (another session, a shell outside Claude Code) is invisible to it.
- The `status-reminder` reminder on Stop makes Claude take one more turn. It comes once per step, so the cost is small next to what it saves.

## Sources

Anthropic:
- Claude Code docs: [Manage costs effectively](https://code.claude.com/docs/en/costs), [How Claude Code uses prompt caching](https://code.claude.com/docs/en/prompt-caching), [Explore the context window](https://code.claude.com/docs/en/context-window), [Model configuration](https://code.claude.com/docs/en/model-config), [Hooks](https://code.claude.com/docs/en/hooks) (PreCompact: stdout becomes instructions for the compaction summary), [Environment variables](https://code.claude.com/docs/en/env-vars), [Settings](https://code.claude.com/docs/en/settings)
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)

Community (unverified; not opened when this page was written):
- [CLAUDE_AUTOCOMPACT_PCT_OVERRIDE cannot raise the threshold above the default (83%)](https://claudeissues.com/issue/31806-claude-autocompact-pct-override-cannot-raise-threshold-above-default-83)
- [CLAUDE_AUTOCOMPACT_PCT_OVERRIDE in the settings.json env block silently ignored](https://claudeissues.com/issue/63186-claude-autocompact-pct-override-in-settings-json-env-block-silently-ignored-by-a)
- [Remote/bridge-attached sessions silently disable threshold auto-compaction](https://claudeissues.com/issue/70477-remote-bridge-attached-sessions-silently-disable-threshold-auto-compaction-and-i)
- [Claude Code autocompact reference (community notes)](https://pkm-x9l.pages.dev/reference/claude-code-autocompact)
