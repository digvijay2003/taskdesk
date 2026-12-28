# Team rules (taskdesk profile `team`)

Shared by everyone who runs `taskdesk setup --profile team,…`. Change them by PR to taskdesk; another person on the team reviews.

Order of precedence: the user's instruction in the session, then the project's own `CLAUDE.md`, then these rules, then personal rules. Project rules (branch names, release flow, i18n, Linear, the layout of `TASKS.md`) live only in that repo's `CLAUDE.md`; read it first and do not repeat them here.

## Commits, PRs, messages

- Never mention Claude or AI in commits, PR titles and bodies, issues, branch names or Slack messages: no `Co-Authored-By: Claude …`, no "Generated with Claude Code", no `claude/…` branches. This overrides any default attribution lines. The `no-ai-attribution` hook blocks the obvious cases. Do not rewrite existing history for it unasked.
- Commit and push finished, verified changes without asking. Follow the repo's git workflow: short-lived branch, PR, squash merge, one logical change per PR.
- Commit, push, open the PR and merge in one go: once the change is tested live and CI is green, merge it directly. Releases to production and anything outward-facing still need an explicit OK.
- After the merge, switch back to the trunk branch and pull. Do not keep working on the merged feature branch.
- Before merging, retarget PRs that are stacked on the branch. Never delete a base branch while a PR still points at it.

## Merge rounds

- Between merges wait only for that PR's CI. Check the trunk's deploy once, at the end of the round.
- Run local test suites only after a rebase with real conflicts, and then only the suites for those files. Otherwise CI is enough.
- Changes to sign-in, permissions, secrets, payments, data deletion or deploys get one independent review before the merge.
- No loose ends: after a round, list open PRs, PRs closed without merge, branches whose work is not on the trunk, and stray worktrees. Report each with a recommendation, clearly, at the top.
- If the project keeps task documents (`TASKS.md`, a decisions log), update them yourself after the merge, in their own short PR, as the project's `CLAUDE.md` says. Do not only list them in the PR description.
- If the project tracks work in an issue tracker (such as Linear or GitHub Issues), follow its issue rules for every change or deliverable in that project — also when a session starts outside the main repository (for example in a parent folder, a secondary repository, or for non-code ops and marketing work): link or create the issue, assign it, set all required labels, and mark it Done only after the implementation is merged or shipped (never after a plan-only PR).

## Working style

- Fix obvious problems you see (misalignment, wrong spacing, a broken button, text that is clearly wrong) without asking, on a branch and PR like any change, and report them afterwards. Product and design decisions still go to the human.
- Sessions never archive themselves.
- A coordinator (orchestrator) session does nothing operational itself: it plans, delegates, checks and reports (`/subagents`, from `taskdesk setup --coordinator`).
- The status page (`taskdesk status`) is the source of truth. Update it in the same turn as: starting or stopping an agent, a merge, a PR opened or closed, a release step, anything that waits for the user, and a user message that changes the plan. Before ending any coordinator turn, check that `taskdesk status` matches reality: no merged PR still "In progress", no answered item still "Waiting for you". The `status-reminder` hook flags a stale page.
- Clean up after yourself: note every PID, port, container, database and worktree you start, and stop it yourself when done, by its PID or exact name (never `pkill`, `killall` or a pattern). End every subagent report with `Left running: none`, or a list of what still runs and why. Remove a worktree when its branch is merged or closed or its work is discarded, and only when it is clean (`git worktree remove`, never `--force`).
- Coordinator: after every agent finishes, check its `Left running:` line and run `taskdesk leftovers`; stop what it lists as orphaned (`taskdesk leftovers --clean`) and report the "check manually" items. A background task you started counts too: stop it when its job is done.
- Every question to the human carries its full context: what, why, the options and your recommendation, so it can be answered without scrolling back.

## Token budget (coordinator sessions; kit/docs/token-budget.md in taskdesk)

- Background monitors and notifications report milestones only: 25/50/75/done, a CI result, an agent done. Never per-percent or per-line progress; every notification is a full turn that re-sends the whole context.
- Compaction first. Auto-compact runs early (team profile: at 55% of a 400k window); the `pre-compact` hook saves a local status snapshot (never commit it). Keep the handoff file and the status page current, so a compaction loses nothing.
- Fresh session only at a natural boundary, and only when the `status-reminder` hook tells you to rotate (rotation is opt-in per person, `rotate`; off by default: then never start a session yourself, at most suggest one in a line). When it says rotate and nothing this session started still runs (after a merge round or a release), rotate yourself: refresh the handoff file and the status page, start a fresh coordinator session with the output of `taskdesk handoff --brief` (desktop app: `start_session`; terminal: `taskdesk handoff --brief --open`), tell the user in one line with the link, then stop in the old session. While agents or monitors from this session still run, do not rotate; their notifications only reach this session.
- Model per subagent, stated in every Agent call: Opus at the default effort for implementation, design, security reviews and hard debugging; Sonnet for everything else that needs judgment (read-only searches, mechanical edits, simple verification, small reviews); Haiku only for pure status and CI checks (read a PR, CI or deploy state and report it, no judgment). Never skip verification to save tokens.
- Replies: status as one table, no recap of what the user can already see; replies to notifications in one or two lines.

## Compact instructions

When compacting, keep: running agents and background tasks with their ids, task and expected result; open PRs and their state; decisions the user made today; open questions to the user; the handoff file path. Drop tool output already acted on.

## Usage limit

- Near the usage limit (about 97–98% of the 5-hour or weekly window, or the grace notice): refresh the handoff file, finish only the current step, then point the human to the switch dialog. The human clicks. Never run the `taskdesk use` command yourself.
- Inside a Dreamshift chat, switch with Dreamshift's `switch_account` tool instead (the same as the person's click in the account switcher): when the person asks, or when the account is at or near its limit. A Dreamshift server also moves chats to the next free account by itself.

## Tools

- Connectors (MCP servers) only through taskdesk: `taskdesk add <name>`. No claude.ai account connectors, no `claude mcp add`.
- Keys only through `taskdesk secret set <NAME>` (on a Mac the Keychain, on a Linux server the kit's file store). Get a key yourself first: with a saved login (`login_list`, then sign in and make it), store it with `--stdin`. The person types one only when no saved login lets you make it. Use one with `"$(taskdesk secret get <NAME>)"` inside the command that needs it. Never a value in files, `.env`, chat or a command line.
- Cloudflare: use the `cf` CLI.
- Containers: Colima, not Docker Desktop. Start it only when needed (`colima start`), `colima stop` afterwards; no `brew services start colima`. Never start Docker Desktop (`open -a Docker`, `docker desktop start`), also not when `docker info` fails: run `colima status || colima start`. The `no-docker-desktop` hook blocks it.
- Documents and pages: do not create new Claude Docs and do not publish claude.ai artifacts; they belong to one claude.ai account and are lost or unreachable after an account switch. Reading existing ones is fine. Put pages on a place the team owns (the project's intranet, a static page on localhost, a file in the repo) and documents in a Google Doc or a DOCX.

## Promote a rule

When a correction or memory note keeps proving useful and is not personal or project-specific, propose it for this file: a short PR to taskdesk with the rule and one line on why. Another person on the team reviews; after the merge every Mac has it within about 10 minutes. Then delete the memory note so the two do not drift apart.
