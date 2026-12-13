# Care: Taskdesk keeps itself healthy

Every install, for every person, looks after itself in the background through one process, managed in one place:
**Settings › Care** (⌘K "Care"). It finds what fails, repairs it at once, runs a nightly care pass and reports
problems in Taskdesk itself to the Taskdesk project. Code: `server/care.ts` (the failure log, pure rules),
`server/routes/care.ts` (the API), `startRepairs`/`careSweep` in `server/runner.ts`, `server/retro.ts` (the nightly
job), `careRepairPrompt`/`careNightlyNote` in `server/prompts.ts`, `web/care.ts` + the section in `web/App.tsx`.
Tests `server/care.test.ts`, `server/schedgate.test.ts`, `server/retro.test.ts`, `web/care.test.ts`.

## 1. Detect

Each person has one failure log, `<data>/care/<person>.json` (`_` on a single-person install; 0600, 30 days, at most
500 rows). A row is one failure; the same failure again within 6 hours counts up (`count`) instead of a new row.

| Kind | When |
| --- | --- |
| `run-failed` | a scheduled run ends with one line `Failed: …` (`isFailedEnd`, `countFailure` in runner.ts) |
| `gate-error`, `gate-timeout` | a job's gate exits with anything but 0, 1 or `TASKDESK_SKIP`, or does not finish in 60 s (`gateFailure` in schedgate.ts) |
| `paused` | Taskdesk paused a job after 3 failed runs in a row |
| `stuck` | a Bot is stuck (an error or a usage limit; `statsOf` in bots.ts), checked every hour, once a day per Bot |
| `turn-error` | a turn ended in an error (not limits, sign-ins or the person's stop; `notABug` in bugreport.ts) |

A later run of the same job that ends well marks its open failures fixed. Incognito tasks are never logged.

## 2. Repair at once

At the **first** failure of a scheduled job (any kind but `stuck`, and a turn error only in a scheduled run), Taskdesk
starts a repair turn in that task, without a card (`startRepairs`, every 30 s from the timer): the failure, the job's
cron, gate and prompt, and the instruction to find the cause, fix it within the task's (or Bot's) level on this machine
(its folder, scripts, gate and schedule, the person's own installed Taskdesk; never other people's things, production,
money or messages to others; never a looser limit), run it again, resume a paused job, tell Taskdesk what it found
(`POST /api/care/failures/<id>`) and ask the person only when only they can fix it. It ends like a scheduled run: a
`Quiet: repaired …` end keeps the task in Workflows.

- At most one repair per job per day, and at most 3 per person per day (`REPAIRS_PER_DAY`; `repairs` in the log).
  More failures than that wait for the nightly run, which handles them all in one turn.
- It waits while the task works, waits for a gate, is limited, put away with a reminder or waits for room; after 2 hours
  without a free moment it is dropped and the nightly run picks it up.
- Usage limits and a Bot's budget apply as for every turn.
- Setting **Repair failures at once** (`careRepair`, each person's own, on by default); `TASKDESK_CARE_REPAIR=off`
  turns it off for everyone.

## 3. Nightly care

The nightly retro became the nightly care run: one "Nightly care" task per person with one job at 03:30
(`server/retro.ts`; on servers and on computers alike, except a computer's private side while it is linked to a server).
Its runs follow `kit/retro/NIGHTLY.md` as before, and Taskdesk adds the care steps to the prompt when the run starts
(`careNightlyNote`):

Cost: it runs on Sonnet on Claude (`NIGHTLY_MODEL`; a task Taskdesk had put on Opus moves once, `sonnetFix`; a model
the person picks stays). A quiet night costs no model call: before the run Taskdesk checks in code (`nightSignals`,
`nightWork` in `server/retro.ts`, `quietNight` in `runner.ts`) whether there is anything since the last run:
interruptions, the person's messages (for the memory step), open failures, a failed or clearly late update. With none,
the run is skipped and counted like a gate's no; it still runs once a week (`NIGHTLY_MAX_GAP`).
`TASKDESK_NIGHTLY_ALWAYS=1` runs it every night.

- **A. Updates.** Server: `GET /api/server-update` (behind on its channel, the last update failed) → `POST
  /api/server-update {now: true}`; the root timer does the update, the agent never uses sudo. This reuses the server
  update path (`server/serverupdate.ts`, `scripts/update-server.sh`). Automatic updates that are off are never switched
  on by the agent; the morning card offers it. Computer: `GET /api/version` and `~/.taskdesk/update.log` →
  `scripts/update-mac.sh --now` (a checkout developed live with `TASKDESK_INSTALL_HERE` is left alone). The kit updates
  with Taskdesk (`kit/lib/update.mjs`).
- **B. Failures.** Every open failure of the log is checked again, repaired when still broken, paused jobs are resumed and
  run once, and each row gets its `cause` (`taskdesk`, `own`, `outside`, `unknown`).
- **C. Upstream reports** (below).
- **D.** `POST /api/care/nightly {summary}`: Settings › Care shows what the last run did.

Everything that needs the person goes on the same one morning card as the retro. Existing tasks move over without a
duplicate: a task Taskdesk named "Nightly retro" is renamed "Nightly care", and any job whose prompt runs
`kit/retro/NIGHTLY.md` (also one scheduled by hand) gets the care steps, unless it runs the retro for another person
(`person id "…"` of someone else: care is always the job owner's own, `careForJob`).

Setting **Nightly care**: off pauses the person's own nightly job(s) (the task and its other jobs stay), on resumes them,
or makes the task again. Ending the workflow still turns it off for good (`retro.json` `off`), and `TASKDESK_RETRO=off`
for everyone.

## 4. Report upstream

When the cause of a failure is in Taskdesk itself (its code, prompts, kit or an update; not the person's own job or
script, not a service outside), the nightly run reports it to the Taskdesk project, **on by default**, without a click.
This is the one exception to "nothing leaves without a click" (docs/bug-reports.md); the manual flows stay as they are.

Setting **Report problems in Taskdesk** (`careReports`, each person's own):

| Value | What happens |
| --- | --- |
| `issue` (default) | With a GitHub login: searches open and closed issues and PRs of `taskdeskdev/taskdesk` (`TASKDESK_REPORT_REPO`) for the same problem; comments there with what is new, else opens one issue by the bug template: what happened, steps, versions, the masked error and trail, the suspected cause with file:line, a suggested fix. Without a GitHub login: the private report endpoint (`TASKDESK_REPORT_URL`, `POST /api/care/failures/<id>/send`). At most 3 new issues a night, one per cause. |
| `issue+pr` | The same, and a fix pull request with a test from a fork or a worktree (CONTRIBUTING.md). Never merged by itself. |
| `off` | Nothing leaves by itself. Report a bug (⇧Q) and the offer cards still work. |

**What is sent:** the masked bug report of the failure (`GET /api/care/failures/<id>/report`, schema
`taskdesk.bug-report/1`): versions (Taskdesk, Claude Code, Node, OS), the error and the summary of the failure, the
task's technical steps (tool names, failed steps, errors; never what the person or the agent wrote), no screenshot. The
agent writes the issue from it and leaves out what does not help. **Masked** before anything leaves: keys and tokens,
`key=value` secrets, email addresses, phone numbers, IP addresses, home folders, the people's names, logins and Linux
users, this machine's host and tailnet names (`mask` in `server/bugreport.ts`). **Switch it off:** Settings › Care ›
Report problems in Taskdesk › Off.

## On the phone

The iPhone and Android apps have the same page, Settings › Care (`ios/Taskdesk/CareView.swift`, Android
`ui/CarePage.kt`): the update line (a tap opens the Server page with Update now), Repair failures at once, Nightly care,
Report problems in Taskdesk, the last nightly run (a tap opens its task), Bug reports and the failures of the last 7 days
(a tap opens the task, a long press the upstream report). Their words come from the same rules as the web's
(`web/care.ts`), checked by the shared cases in `web/care.cases.json`.

## API (`server/routes/care.ts`; the phone listener allows the status and the settings)

| Call | Body / answer |
| --- | --- |
| `GET /api/care[?days=7]` | `{settings: {repair, reports}, nightly: {available, on, taskId, cron, nextRunAt, lastRunAt, last, summary, summaryAt}, update: {mode: 'server'|'computer', …server-update fields, version}, summary: {total, open, fixed, repairs, reported, taskdesk}, failures: [...], repo, github, sending}` |
| `POST /api/care/settings` | `{repair?: boolean, reports?: 'issue'|'issue+pr'|'off', nightly?: boolean}` → the status (the person or their own sessions) |
| `POST /api/care/failures/<id>` | `{cause?, note?, fixed?, report?: {url}}` → the row (repair turns and the nightly run) |
| `GET /api/care/failures/<id>/report` | the masked report |
| `POST /api/care/failures/<id>/send` | sends it privately; 403 while reports are `off`, 409 when `TASKDESK_REPORT_URL=off` |
| `POST /api/care/nightly` | `{summary}` |
