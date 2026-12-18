[← README](../README.md)

# Same setup on every Mac

The kit is part of Dreamshift, so everyone runs the same version of it: a change goes in through a pull request to Dreamshift, and once it is merged every Mac and the server pick it up with Dreamshift itself (Mac: `~/.taskdesk/app` follows the trunk within 5 minutes, `scripts/update-mac.sh`, which runs `taskdesk setup` again with that Mac's own choices; server: every deploy copies the kit to `/opt/taskdesk/kit`). The kit never pulls or updates itself; `taskdesk update`, `doctor` and `status` only say so.

## Shared and personal

| Comes from the repo (same everywhere) | Stays on each Mac (its own) |
|---|---|
| Profile skills, the coordinator skill | Accounts and saved logins (Keychain) |
| Shared global rules (`profiles/<team>/CLAUDE.md`) | Connector keys and OAuth logins |
| Hooks (focus, awake), the watcher, the sync job, the status page code | Which profiles, and which options (`--focus`, `--awake`, `--usage`, `--coordinator`, `--strict` …) |
| Recipes (pinned connector versions) | The coordinator's state folder (`--coordinator-dir`) and port |

Each Mac's choices live in `~/.config/taskdesk/config.json`. Setup writes every flag you give it there and reads it back when a flag is missing, so a plain `taskdesk setup` repeats exactly this Mac's setup without asking. Dreamshift's update relies on that.

## Where rules go

- **Rules of one project** (a project's i18n rule, a repo's test commands, its release flow) belong in that project's own `CLAUDE.md`. They travel with the project's repo and reach everyone who works in it.
- **Global rules everyone on the team should follow everywhere** go into the kit: `profiles/team/CLAUDE.md` (the shared team profile, stacked with your company and personal profiles, see [Profiles](profiles.md#layers-team-company-personal)) for short rules (setup imports it into `~/.claude/CLAUDE.md` in a marked block, the rest of that file stays yours), or a skill under `profiles/<team>/skills/` for a longer way of working.
- **Personal rules** (your writing style, the language you want answers in, agent host settings, your folders, accounts and people) stay personal: in your own profile `profiles/<you>`, or in your own `~/.claude/CLAUDE.md` outside the kit's block. Private details never go into the repo.
- **A rule that proved useful** moves up by PR: [Promote a rule](profiles.md#promote-a-rule).

## For maintainers

- A new optional feature: off by default (setup only touches it once chosen), a `--<flag>` / `--no-<flag>` pair stored in config.json.
