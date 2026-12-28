# Nightly retro (report + PR mode)

Goal: fewer interruptions per finished chat. The person should only review results, not unblock agents.
You run this as a scheduled Dreamshift turn at night. State lives in `~/.claude/retro/` (`ledger.json`, `runs/<day>/`, `reports/<day>.md`).
Taxonomy: `taxonomy.md` next to this file. Scripts: `extract.mjs`, `ledger.mjs` next to this file.

## 1. Extract (last run until now)
Dreamshift makes one "Nightly retro" chat per person (`server/retro.ts`) that runs this every night at 03:30.
```bash
D=$(date +%F); W=~/.claude/retro/runs/$D; mkdir -p $W ~/.claude/retro/reports
SINCE=$(jq -r '.lastRun // empty' ~/.claude/retro/ledger.json 2>/dev/null); SINCE=${SINCE:-$(date -d '-1 day' -Is)}
```
Then call the taskdesk `api` tool: `GET /api/retro/episodes?since=<SINCE>`. It returns `{ metrics, episodes }` for your own chats only. Write `metrics` to `$W/metrics.json` and each episode as one line to `$W/episodes.jsonl` (a large result is saved to a file: read it from there).
Backfill or a copied data folder: `node /opt/taskdesk/kit/retro/extract.mjs --data <dir> --person <id> --since <time> --metrics $W/metrics.json > $W/episodes.jsonl`.
No episodes: write a one-line report, set `lastRun`, skip steps 2–4, and still do step 5 (Memory).

## 2. Label
Label every episode with the taxonomy. Over 150 episodes: split into chunks and let subagents (model sonnet) label them in parallel, each writing `labels-NN.jsonl`; join them in order into `$W/labels.jsonl`. Reuse the pattern slugs that already are in `ledger.json` (`jq -r '.patterns|keys[]'`) before you invent a new one.

## 3. Ledger
```bash
node /opt/taskdesk/kit/retro/ledger.mjs --ledger ~/.claude/retro/ledger.json --episodes $W/episodes.jsonl --labels $W/labels.jsonl --metrics $W/metrics.json --day $D > ~/.claude/retro/reports/$D.md
```
Then set `.lastRun` in `ledger.json` to the time you started step 1.
Check open remedy PRs (`gh pr list --author @me --search "retro:" --state all`): a merged one sets its patterns to `"status":"fixed","fixedOn":"<day>"`.

## 3b. Router calibration (Automatic)
Call the taskdesk `api` tool: `GET /api/retro/routes?since=<SINCE>`. It returns `{ summary, outcomes, rows }` for your own chats: every start pick of Automatic (`model`: `opus` = the strong model, `sonnet` = the fast one, on any subscription; `effort`: `low` | `medium` | `high`, bounded by mode; `provider` says which; with the mode and the router's reason), every move up to the strong model, and per task a `verdict`:
- `under-pick`: it started on the fast model and had to move up (errors, stuck, early check). The start pick was too low.
- `check`: it started on the strong model and ended in 2 turns or fewer. Read its title and first message: was the fast one enough?
- `ok`: nothing to see.
Write it to `$W/routes.json` and add one line to the report: chats, fast/strong share, under-picks, checks. Keep a running count per kind of task in `ledger.json` under `.router` (slug → `{under, over, examples}`; an `over` is a `check` that clearly was small work).
A kind of task with 3 or more under-picks or over-picks (across nights) is a pattern like the others in step 4: its remedy is a change to `routeSystem` or `earlySystem` in `server/modelroute.ts` (layer "Dreamshift prompts"). The PR names the examples and must keep the fail-safe (doubt → strong in Balanced). Test the new text against the examples with Haiku (two calls each, as Automatic does) before you open it.

## 4. Remedies (at most 3 new per night)
First check what is already fixed, so nothing is fixed twice:
- PRs merged since the last run in the repos you would touch (`gh pr list --state merged --search "merged:>=<lastRun date>"`) and open PRs of other chats (`gh pr list --state open`): a pattern one of them covers gets `"status":"fixed"` (merged) or `"status":"in-progress"` (open) with the PR number, and no new remedy.
- Working chats (`list_tasks`): a chat that already works on the pattern's topic gets no parallel remedy; name it in the report.
- The code or rule itself: grep the current master and the person's memory and rules for the behavior. A rule that exists but is not followed needs a stronger place (prompt, orchestrator, code), not a second copy of the rule.
Pick patterns with `count >= 3` (or one that cost the person a lot of time) whose status is `open` or `regressed` and that have no open remedy. For each, choose the lowest layer that fixes it:

| Layer | Where | How |
|---|---|---|
| memory | the Dreamshift memory (`memory_save`) | propose the exact note on the morning card; save it after the OK |
| global rules | the person's global CLAUDE.md (source on the Mac: a Dreamshift profile or `~/.claude/CLAUDE.md`) | propose the exact diff on the card |
| repo rules / skill | that repo's CLAUDE.md or skill | branch `retro/<slug>`, PR, do not merge |
| Dreamshift prompts / orchestrator | `server/prompts.ts`, `server/runner.ts` (judge) | PR in the Dreamshift repo, with a test where one fits, do not merge |
| Dreamshift / kit code | the bug's file | PR, tests, `pnpm typecheck`, do not merge |
| access grant | a key, SSH access, a standing permission | ask on the morning card, once |

Rules:
- PR titles start with `retro:`. The PR text names the pattern, its count, 2-3 example episodes (no secrets, no customer data) and how the change removes the interruption.
- Never make a hard limit looser on your own: production, money, messages to other people, prompt text the assistant reads, secrets, AI attribution. For these, only propose to batch the questions or to prepare the work so one click is enough.
- A rule that only one person's answers taught goes into that person's memory or rules, not into shared prompts.
- Prefer one general rule over many narrow ones. Before you add a rule, search for an existing one that says nearly the same; change that one instead.
- Sundays: also read the person's memory index and global rules for duplicates and contradictions, and propose one merge.

## 5. Memory (every night, also without episodes)
The person's Dreamshift memory is one store every engine shares (docs/memory.md): a folder of notes, one fact per note, and an index (`MEMORY.md`) every session reads. Keep it right, small and complete. Use only the taskdesk tools and the `api` tool, never the files directly, so it works on any server and with any model.
1. Read the state: `api` `GET /api/memory` (every note without its text, `lint`: duplicates, notes over the limits, missing types or index lines, paths in notes that no longer exist, the index size; the trash). Then `POST /api/memory/import` (Claude Code's own memory folders, in case a session outside Dreamshift wrote there).
2. Capture: `api` `GET /api/memory/day?since=<SINCE>` gives the person's messages of the day across their chats, each with the agent's text before it. Look for what a later session must know and no note says yet: a correction ("no, do it like …"), a confirmed way of working that was not obvious, a preference, a decision with its reason, a lasting fact about the person, their people, projects or tools, where something is. Not: what the repo or its CLAUDE.md already records, one-off task details, secrets, what a connector returned. Before you save, `memory_search` for the topic: update that note (same name) instead of adding one. Save with `memory_save` (type, one-line description that says when it matters, the fact, the why for feedback and project notes; `this_folder_only` when it only matters in that repository).
3. Clean up (apply yourself; every change goes to the trash first, so the person can undo it in Settings › Memory):
   - duplicates from `lint` and notes that say the same in other words: merge into the better one (`memory_save` with its name, the union of the facts), `memory_forget` the other;
   - contradictions: keep the newer fact (the `updated` date, or the day's messages), forget or fix the older;
   - notes in `lint.secrets` (a key, token or password written out): take the secret out (`memory_save` without it, a pointer to where it lives instead) or forget the note; never copy the secret anywhere;
   - stale notes: a path in `lint.gonePaths` that is really gone, a tool, host or flag that no longer exists (check it: `ls`, `grep` the repo, `which`), a "superseded" note, a progress log or a finished one-off: forget it or fix it;
   - over the limits: split a long note into facts, shorten a long description;
   - a rule that holds for every project of the person belongs in their global rules, not memory: propose the move on the card (step 6) and keep the note until the OK.
4. The index: `POST /api/memory/reindex`. When `lint.indexOver` is true (over 4 KB), shorten the longest index lines' hooks (`memory_save` with `title`, and a shorter description) until it fits; the most useful notes first.
5. Note in the report: notes before → after, saved, merged, forgotten (each name with one line why), the index size.
Never forget a note the person wrote or confirmed in the last 7 days unless the day's messages say it is wrong. Never put secrets or customer data into a note.

## 6. Morning card
One `ask_user` card (never two), short:
- the metrics line and the trend against the last 7 days (`ledger.json` `.days`),
- top 5 open patterns with counts,
- the PRs you opened (links),
- memory: one line (notes before → after, saved, merged, forgotten; the names of what was forgotten), and the proposed moves of notes into rules,
- the proposed memory / rule / access changes, each with the exact text.
Options: "Apply all (Recommended)" (you then write the memory/rule changes and merge the PRs after green CI, deploy as the repo says), "Review one by one" (the card's own Skip leaves tonight's changes out).
