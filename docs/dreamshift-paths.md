# Folders under the name Dreamshift

Taskdesk is called Dreamshift now, and its folders get the new name too. Each folder moves once, by itself, at the next update or start; its old name stays as a link to the new folder. Scripts, cron jobs, units, agents and anything else that names an old path keep working.

## What moves

| Where | Old name | New name |
| --- | --- | --- |
| Each person (Mac, Linux) | `~/.taskdesk` | `~/.dreamshift` |
| | `~/.config/taskdesk` | `~/.config/dreamshift` |
| | `~/.cache/taskdesk` | `~/.cache/dreamshift` |
| | `~/.local/share/taskdesk` | `~/.local/share/dreamshift` |
| | `~/.config/taskdesk-hosting` | `~/.config/dreamshift-hosting` |
| Windows | `%USERPROFILE%\.taskdesk` | `%USERPROFILE%\.dreamshift` (the old name is a junction) |
| Server | `/srv/taskdesk` | `/srv/dreamshift` |
| | `/etc/taskdesk` | `/etc/dreamshift` |
| | `/opt/taskdesk` | `/opt/dreamshift` |

On a server every person's home (the service user `taskdesk` and each `td-*` person) moves too, as that person.

## What keeps its name

- Service and job names: the launchd jobs `dev.taskdesk.*`, the systemd units `taskdesk*.service`, `taskdesk-gateway@…`, the Linux users `taskdesk` and `td-*`.
- The desktop app's own settings: `~/Library/Application Support/Taskdesk`, `%APPDATA%\Taskdesk`, `~/.config/Taskdesk` (Electron's folder) and the Windows install folder `%LOCALAPPDATA%\taskdesk`.
- On a server: `/opt/taskdesk-deploy`, `/srv/taskdesk-shared`, `/var/lib/taskdesk-*`, `/run/taskdesk*`, `/usr/local/lib/taskdesk*`, `/home/taskdesk`.
- Keychain items, logs in `~/Library/Logs`, and the settings of Claude Code and other programs. These still name the old paths, which keep working through the links.

## When it moves

A folder moves only while nothing of Dreamshift runs on it:

- **Mac, set up with `install.sh`:** at the next update that restarts the service (`scripts/restart-service.sh`, after launchd stopped the old service).
- **Mac app (its own service):** at the next app update or start that loads the service again, once launchd stopped the old one.
- **Linux app:** at the next start of the app, before it starts its service.
- **Windows app:** at the next start of the app (Windows runs no service).
- **Server:** at the next deploy (`install-server.sh`, also through `update-server.sh` and the automatic updates). The service, the server browser, published pages and the connector gateways stop for the move and start again; this happens once. The server browser's tabs open again afterwards. A person added later moves at the next deploy after that (only the service and that person's gateway restart).

How it moves: a rename within the same file system, which is atomic. Across file systems the folder is copied, every file is compared, and only then the new folder takes its place; the original stays next to it as `<old>.before-dreamshift`. The old name becomes a link (relative on Mac and Linux; a junction on Windows).

Never over anything:

- When the new name is there already with content, nothing moves. The old folder stays in use.
- An empty new folder, or a new name that links back to the old folder, is taken away first.
- A mount point, a file, or a link of your own at the old name stays as it is.
- When something fails (no permission, the link cannot be made), everything stays or goes back as it was. The next start tries again.

Claude Code keeps a session's history under its start folder. A session that started in a moved folder has its history moved along, so resuming finds it. A session that was still writing in the last 5 minutes moves at the next run instead.

## How long the old names work

The links stay. `LINKS_UNTIL` in `kit/lib/dreamshift-paths.cjs` (2027-06-30) is the earliest day a later change may remove them, and nothing removes them on that day by itself. We suggest keeping them: other programs' settings (Claude Code's memory folder, people's scripts, cron jobs) point at the old names.

## Turning it off and going back

- `TASKDESK_MOVE_PATHS=0` in the service's environment (Mac: the shell that runs `update-mac.sh`; server: when you run `install-server.sh`/`update-server.sh`; desktop app: its environment) keeps every folder at its old name.
- To see the state: `node <kit>/lib/dreamshift-paths.cjs status` (a person) or `sudo node /opt/taskdesk/kit/lib/dreamshift-paths.cjs status --server --homes /home/taskdesk,/home/td-alice`.
- To undo, with the service stopped: `node <kit>/lib/dreamshift-paths.cjs undo` as the person (`--home DIR` for another home of yours); on a server `sudo node /opt/dreamshift/kit/lib/dreamshift-paths.cjs undo --server` for `/etc`, `/srv` and `/opt`, and as each person `undo --home ~`. Set `TASKDESK_MOVE_PATHS=0` before the next start, or the next start moves them again.

## Backups

`taskdesk-backup` backs up `/etc/taskdesk` as `/etc/dreamshift` after the move (restic would keep only the link). `/srv/taskdesk/data` keeps its path in the snapshots. A snapshot from before the move restores onto a moved server through the links. Restore a snapshot from after the move onto a server whose folders have moved too (a server set up with this version or newer).

## Known limits

- **macOS permissions:** a helper in `~/.taskdesk/bin` (Apple speech to text) runs from `~/.dreamshift/bin` after the move. macOS may ask for its permission once more.
- **The Chrome extension** stays at `~/.taskdesk/chrome-extension` (through the link), so Chrome keeps its id.
- **Claude Code's per-folder trust** (`~/.claude.json`) is not changed. A session started for the first time in a moved folder under its new name may ask once whether to trust it.
- **A session running across a server move** in `/srv/taskdesk/...` that writes more than 5 minutes later keeps those lines under the old history folder.
