# Merge queue

Agents and people do not merge into `master` themselves. They label a ready PR `queue`, and one bot merges the labelled PRs one after another. Without it, many sessions merged, rebased and cancelled each other's runs at the same time. With it, builds and deploys always run to the end: nobody cancels a run, and the trunk is never merged into while it is red.

## How a PR gets in

1. The core checks are green and the review is done (and the independent review where the team rules ask for one). Then: `gh pr edit <n> --add-label queue`. A fix that must go first, also while `master` is red: `queue:hotfix`.
2. Wait for it with `node scripts/merge-queue/merge-queue.mjs wait <n>`. Exit 0: merged. Exit 1: the queue took it out (`queue:blocked`) and printed the reason; fix the branch, push, add `queue` again. Exit 2: not labelled. Exit 3: GitHub did not answer for 5 minutes. It asks GraphQL every 30 s; never wait with `gh run watch` or `gh pr checks --watch` at their default intervals (every session shares one REST quota; the hook wants `--interval 60` or more).
3. After the merge, put it live as usual (servers also update themselves from `master`).

The team profile's `merge-needs-green` hook refuses a direct `gh pr merge` (and the GitHub MCP merge) of a same-repo PR into `master` in a repository that has the `queue` label (stacked PRs, and forks when the queue cannot take them, may still be merged by hand), and refuses `gh run cancel` and the REST cancel calls unless the command starts with `TASKDESK_EMERGENCY=1` (kit/docs/profiles.md).

## What the bot does (every 30 s)

- **Order**: `queue:hotfix` first, then by the time the label was added.
- **Checks that decide**: the required checks, the CI core: `Typecheck, test, build`, `Server mode (Linux)`, `Secret scan` and `Private data scan`. All must be there and green on the PR's head commit. Everything else (iOS, Android, the design audit, the desktop builds, mesh, native) never blocks.
- **Merge as is when it is safe**: checks green and GitHub sees no conflict. When the PR is behind `master`, it is merged without an update as long as `master` changed none of the files it changes (`CHANGELOG.md` excepted: each PR adds its own lines there). It is a squash merge with `--match-head-commit`, so a push in between is never merged unseen. At most 5 such merges per pass, so a clash between two PRs shows up in `master`'s CI before more pile on.
- **Update first when files overlap**: the bot merges `master` into the branch in its own clone and pushes (a normal push, so CI runs again), and a later pass merges it. A conflict only in `CHANGELOG.md` is resolved by keeping both sides.
- **Refused by the branch rules**: when GitHub refuses the merge by its base branch policy (a long-behind branch can miss a check that became required), the queue merges `master` into the branch once per commit for fresh checks.
- **Take it out** (`queue` off, `queue:blocked` on, one comment with the reason): any other conflict, or red checks.
- **Trunk health**: the newest push run of `ci.yml` on `master` whose core jobs (`Typecheck, test, build`, `Server mode (Linux)`, `Secret scan`) finished, judged only by them: the desktop jobs that run after the merge never hold the queue. Red, being re-run or none found: normal merges wait, only `queue:hotfix` goes in, until `master` is green again. A red run is re-run once when it has finished (a flaky runner should not stop everyone).
- **PRs from forks**: the same rules, plus two. The newest commit needs an approving review (an approval of an older commit is not enough; the queue's own update of an approved commit counts, by the commit it recorded in its state, never by a commit's message). And the queue pushes an update (a conflict, shared files) to the fork only when the author allows edits by maintainers; otherwise it takes the PR out with a comment asking for a rebase, and a maintainer puts it back after the push. GitHub holds a fork's CI runs until a maintainer approves them: the queue approves them for reviewed code (at most one look per PR and commit every 10 minutes).
- **Not handled**: PRs whose head is this repository's `master`; merge those by hand.
- **Status**: one GitHub issue labelled `merge-queue-status` ("Merge queue") shows what the bot holds and why, and each queued PR's step. `node scripts/merge-queue/merge-queue.mjs status` (read-only) and `inspect <n>` show the same from any checkout with a `gh` login.

## Runs on master

Every run that started finishes. The core CI (`ci.yml`'s core jobs, the scans, Android, the design audit) runs once
per commit. The macOS and long jobs (iOS, the desktop app jobs, the Swift helpers) keep at most one running and one
waiting run per branch: a waiting run of an older commit drops out when a newer one queues, since the newer run checks
its code too. GitHub gives the whole organization 5 macOS runners at a time; one per commit piled up for hours.
The TestFlight upload (`testflight.yml`) does the same in one group for all builds; GitHub also drops a macOS job that
waited about an hour without a runner ("not acquired by Runner"), so an hourly run of the same workflow builds master's
head when its newest app change has no `ios-b` tag yet (`scripts/testflight-decide.sh`).

## Emergency

Only in an emergency (a broken `master` that blocks everyone, a run that would ship something harmful) may an agent cancel running runs: label the fix `queue:hotfix` and cancel with `TASKDESK_EMERGENCY=1 gh run cancel <id>  # <the reason>`. Otherwise every run finishes.

## Control

The repository variable `MERGE_QUEUE` steers it from anywhere (`gh` or GitHub's settings page; the bot reads it once its login may):

| Value | Effect |
| --- | --- |
| (unset) | normal |
| `pause <reason>` | merges nothing, no hotfix either |
| `force` | merges while `master` is red (for when the red is known to be unrelated) |

A `gh` login that may not read repository variables (a GitHub App's user token) steers it with labels on the status issue instead: `merge-queue:pause` and `merge-queue:force` (a pause, from either, wins). `node scripts/merge-queue/merge-queue.mjs pause <reason>` / `resume` / `force` set both, as far as the login may.

## Where it runs

On an always-on Linux server of a maintainer, as a systemd user service (`taskdesk-merge-queue`) with that user's `gh` login (merges, labels and comments show as that account; a squash commit keeps the PR's author). It runs from the copy `setup.sh` installed, not from a checkout:

```sh
scripts/merge-queue/setup.sh          # from a clean checkout of master: install or update, restart
scripts/merge-queue/setup.sh --off    # stop
journalctl --user -u taskdesk-merge-queue -f
```

The user needs lingering (`loginctl enable-linger <user>`) so the service runs without a login. Repository and trunk: `MERGE_QUEUE_REPO` (default `taskdeskdev/taskdesk`) and `MERGE_QUEUE_TRUNK` (`master`), in the environment of `setup.sh`; it writes them into the service. The status issue and the queue's PR comments are public. Run `setup.sh` again after a change to the bot.

State (its clone, runs already re-run, blocked PRs, the status issue) is in `~/.local/state/taskdesk-merge-queue/state.json`. Deleting it is safe. Only one merging process runs at a time (a lock file there).

Limits: a PR that is behind but shares no files with `master` is merged without CI on the merged result (the trade-off for speed); a clash between the two turns `master` red, which holds the queue until a `queue:hotfix` fixes it. An error on one PR (a refused merge, a failed fetch or push; a PR whose `refs/pull/N/head` GitHub never made is fetched from its branch instead) is shown in its row and, after 3 passes on the same commit, takes it out with the error; a push that carries workflow changes from `master` needs a `gh` login that may write workflows. The queue is a rule, not a lock: an admin who merges by hand outside an agent session goes around it.
