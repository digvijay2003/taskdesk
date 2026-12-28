---
paths:
  - "kit/lib/dreamshift-paths.cjs"
  - "kit/lib/dreamshift-paths.d.cts"
  - "kit/test/dreamshift-paths.test.mjs"
  - "electron/dreamshift-paths.cjs"
  - "electron/localservice.cjs"
  - "scripts/dreamshift-paths.sh"
  - "scripts/restart-service.sh"
  - "scripts/install-server.sh"
  - "scripts/server/dictation.sh"
  - "scripts/server/taskdesk-backup"
  - "server/datahome.ts"
---

# Dreamshift folder names

Taskdesk's folders move once to the name Dreamshift; the old names stay links to the new folders. Spec and the full list: docs/dreamshift-paths.md.

- What moves: per person `~/.taskdesk`, `~/.config/taskdesk`, `~/.cache/taskdesk`, `~/.local/share/taskdesk`, `~/.config/taskdesk-hosting` (Windows: only `%USERPROFILE%\.taskdesk`, as a junction); per server `/etc/taskdesk`, `/srv/taskdesk`, `/opt/taskdesk`. Nothing else: unit names, launchd labels, `td-*` users, Electron's userData, `%LOCALAPPDATA%\taskdesk`, `/opt/taskdesk-deploy`, `/var/lib/taskdesk-*`, `/run/taskdesk*` and Keychain services keep their names.
- One engine: `kit/lib/dreamshift-paths.cjs` (CommonJS, no dependencies). `electron/dreamshift-paths.cjs` is a byte-for-byte copy (the app ships only `electron/`): after any change run `cp kit/lib/dreamshift-paths.cjs electron/dreamshift-paths.cjs`; the test fails otherwise. `scripts/dreamshift-paths.sh` has the same `pick` rule for shell (`td_pick`) and `td_canon` for root scripts that compare `pwd -P`.
- Code never builds `~/.taskdesk`, `~/.config/taskdesk`, `/srv/taskdesk` itself for a folder it reads or writes: use `homeData()` / `homeConfig()` (`server/datahome.ts`), `homeDataDir` / `configDir` / `cacheDir` / `shareDir` (the engine; kit `CONFIG_DIR`, `CACHE_DIR`), `td_pick` in shell. They give the new name only once the old one is the move's link to it, so code never flips to an empty new folder. `TASKDESK_DATA`, `TASKDESK_KIT_HOME` and the other overrides still win.
- Literal old names stay on purpose where they must stay the same string in every state: launchd plists and `install.sh`/`update-mac.sh` (`~/.taskdesk/app`, so `SERVES_HERE` and the service stamp do not change), systemd units in `deploy/` (systemd follows the links in every path setting, checked with systemd 255), `taskdesk-as`'s exact `/opt/taskdesk/kit/bin/heavy-env`, `server/heavy.ts`, `server/kitcmd.ts`, the memory store's setting `~/.taskdesk/memory` (Claude Code's `autoMemoryDirectory`), the Chrome extension folder (`~/.taskdesk/chrome-extension`: Chrome's id of an unpacked extension comes from its path), agent and tool texts.
- A check that compares a path with the data folder: compare all of `dataDirNames(DATA_DIR)` (as given, real path, other name), never only the configured string. A check that refuses Taskdesk's own folder (Windows `OWN_FILES`, the password import's `POSIX_SAFE_FILE` in `server/routes/passwords.ts`, which matches the real path: after the move that is `.dreamshift`) names both `.taskdesk` and `.dreamshift`. A backup path that is a link goes in as its folder (`taskdesk-backup`: restic would keep only the link).
- When it moves: only while no service of that person or server runs on the folders. Mac (install.sh service): `scripts/restart-service.sh` after the bootout. Mac app's own launchd job: `load(fresh)` in `electron/localservice.cjs` once the old job is gone. Linux app: before it spawns its service child. Windows: `electron/main.cjs` right after the single-instance lock. Server: `dreamshift_move` in `scripts/install-server.sh` at the Service step (stops taskdesk, and for the server folders also taskdesk-browser, taskdesk-pages and every gateway; starts them again). Root moves only `/etc`, `/srv`, `/opt`; each home moves as its person (`runuser`, `person --home H --server-moves`), never as root.
- Claude Code names a session folder by the physical start folder: the engine renames `~/.claude/projects/<old>` to the new name for sessions that started in a moved folder (from the transcripts' `cwd`), merges into a folder of the new name that is there already, and leaves one written to in the last 5 minutes for a later run (every run catches up).
- The links stay. `LINKS_UNTIL` (2027-06-30) is the earliest day a later PR may take them away; nothing removes them by date. `TASKDESK_MOVE_PATHS=0` turns the move off (everything stays at the old names). Undo: `node kit/lib/dreamshift-paths.cjs undo [--home H]` (root on a server: `undo --server`), with the service stopped.
- Tests: `kit/test/dreamshift-paths.test.mjs` (every state, another file system, no permission, failed link, recreated old folder, sessions, server root, CLI), `electron/localservice.test.cjs` (when the app moves), `electron/updater.test.cjs` (Windows uninstall), `server/datahome.test.ts`, `server/winfile.test.ts`, `server/passwordsmac.test.ts` (password import refuses `~/.dreamshift`), `scripts/server-backup.test.mjs`.
