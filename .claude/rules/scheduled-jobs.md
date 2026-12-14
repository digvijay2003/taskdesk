---
paths:
  - "server/addjob.ts"
  - "server/cronzone.ts"
  - "server/routes/settings.ts"
  - "web/repeat.ts"
  - "web/Repeat.tsx"
  - "web/cron.ts"
  - "web/css/new-session.css"
---

The schedule pill, Details and work list use `cronText` in `web/cron.ts`. An hour range shows the first and last run, including the minutes in the final hour. Uneven intervals keep the cron expression, including steps that start over before a full interval has passed.

The phone apps also report their system time zone through `POST /api/settings/time-zone` (#1200). The foreground task-list refresh sends it after connecting and when the zone changes. The dedicated phone route changes only the authenticated person's time zone and replans their jobs that have no zone of their own.

Whitespace between cron fields and at either end does not change which job is scheduled, edited, moved or removed. Replacing a job keeps its id and state file.

Scheduled jobs without an agent (`server/addjob.ts`, tested): `addJob`/`checkCron` add a job for the agent's `schedule` tool and for New task's Repeat chip alike (`POST /api/tasks` with `repeat: {cron, about?}`: the task starts now as usual and gets a fresh job with the person's prompt and every connector; no gate, so at most once an hour, never one date only; a note tells the first turn not to schedule it again). The pure parts (a choice → cron, cron → "Every weekday 9:00", the custom-cron check) are `web/repeat.ts` (tested); the picker is `web/Repeat.tsx` (⇧⌘E on New task, also from anywhere: New scheduled task). Its popover is shadcn's Popover (`PickPopover` in `web/Repeat.tsx`, since #1514), which closes on a press outside; the old `.pick-scrim` and its stylesheet test (#1172) are gone. The page people see as Scheduled (`#/scheduled`; the old `#/workflows` still opens it; the view id stays `workflows`) is `ScheduledPage` in `web/TaskPages.tsx`: one row per job with its schedule in words, next and last run and how it ended, and Run now (R), Pause/Resume (P), Edit schedule (S, `cronJob` → `name-job` with `cron`) and Delete (⌫ twice); J/K pick a row, ↵ opens its task, ⌘K has the same actions for the picked row (`SCHEDULED_ACT`). Resume puts a next run that passed while paused on the cron's next time. Time zone (#1170, like reminders' #949): a cron runs on the person's wall clock, not the server's (`nextCron(cron, from, tz)` in `server/cronzone.ts`, with daylight saving time: a skipped time runs when the clock skipped to, a doubled one once). The app sends `tz` with Repeat (`POST /api/tasks`) and Edit schedule (`name-job` with `cron`); the job keeps it (`WorkflowJob.tz`). A job without one (older jobs, the nightly retro) follows the person's current zone, Settings `timeZone`, which the web app reports on start (`POST /api/settings {timeZone}`, never an agent; a change re-plans those jobs' next run, `replanJobs`); an agent's `schedule` keeps that zone too; without any, the server's zone as before. Repeat's first run counts as the job's last run. Tests `server/cronzone.test.ts`.

Editing a cron or gate (`name-job`) checks the resulting pair with `checkCron`. A job that runs more than once an hour still needs a gate. Omitting the gate keeps it, an empty string removes it, and a gate-only edit keeps the time zone and next run. Tests in `server/addjob.test.ts`.

State files of fresh runs live in `~/.taskdesk/workflow-state/<task>-<job>.md` (`statePath` in `schedgate.ts`). A job whose file is still in the old `~/.claude/workflow-state/` keeps using it (`statePathOf` / `stateFileOf` in `runner.ts`, `legacyStatePath`; remove after 2027-06-30). Test: `runner.test.ts`.
