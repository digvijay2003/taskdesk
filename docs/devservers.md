# Dev servers

Taskdesk runs the dev servers a project names in `.taskdesk/launch.json` (and also reads `.claude/launch.json` as a fallback for existing repos). The preview pane can then start or restart a
page's server in one click, without an agent turn, and a server does not end when the agent's work ends.

## The file

`.taskdesk/launch.json` in the task's folder (or the top folder of its git repository; `.claude/launch.json` is also read as a fallback):

```json
{
  "version": "0.0.1",
  "configurations": [
    { "name": "web", "runtimeExecutable": "npm", "runtimeArgs": ["run", "dev"], "port": 5173 },
    { "name": "api", "runtimeExecutable": "python3", "runtimeArgs": ["-m", "http.server", "5774"], "port": 5774, "cwd": "api", "autoPort": true }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `name` | 1–60 characters, unique in the file |
| `runtimeExecutable`, `runtimeArgs` | the command; every word is passed as it is (no shell) |
| `port` | where it listens (1024–65535); also given as `$PORT` |
| `cwd` | a folder inside the project (no `..`, no absolute path) |
| `env` | extra environment (`NAME: "value"`) |
| `autoPort` | when the port is taken, the next free one; the port in `runtimeArgs` and `url` moves with it |
| `url` | the address to open; default: on a server with the Taskdesk network its share link `taskdesk://netshare/<id>`, on a server with Tailscale `https://<its tailnet name>:<port>`, on a computer `http://localhost:<port>` |

A bad entry is skipped; the list call names it in `errors`.

## How it runs (`server/devservers.ts`)

- **Shared server:** as the task's owner, in a systemd unit of its own (`td-dev-<hash>`, the wrapper's mode `dev`, with
  the same sandbox as the agent's own units). The unit keeps running when the service restarts. Its output goes to the
  journal; `logs` reads it back. Before the command, the server's preview command (`TASKDESK_PREVIEW_COMMAND`, default
  `tailscale serve`) puts the port on the tailnet (best effort).
- **A server with the Taskdesk network** (docs/mesh.md, "Pages and links"): the start shares the port as a network-only
  share link (`server/meshshare.ts`) and answers with it, `taskdesk://netshare/<id>`; every app opens it in the
  preview, also a phone with only the Taskdesk network. The link stays the same across restarts and ends when the task
  is archived or deleted. With Tailscale on the server too, the tailnet step runs as before and the share keeps that
  address, so a device on Tailscale gets the tailnet page; without Tailscale there is no tailnet step.
- **A computer or a single-person server:** a detached process group, its output in `<data>/devservers/<unit>.log`.
- **Tasks on another place** (an SSH place, the person's computer through the channel) and incognito tasks: not
  supported; the calls answer `unsupported` and the agent starts the server itself.
- A start waits up to 45 s until the port answers, else it gives back the last log lines.
- A task's dev servers stop when the task is archived or deleted, and at startup the ones whose task is gone.
- The registry is `<data>/devservers.json`.

## API (owner only; the task's agent too, through `api`)

- `GET /api/tasks/<id>/devservers`: `{root, servers: [{name, port, url, running, startedAt, configured}], errors}`
- `POST /api/tasks/<id>/devservers/<name>/start` (or `restart`): `{ok, url, port, error?, log?}`
- `POST /api/tasks/<id>/devservers/<name>/stop`
- `GET /api/tasks/<id>/devservers/<name>/logs?lines=200`

## In the app

When a preview page does not load and it belongs to a configured server (same address, or the same port on this
server or a local address; `web/devservers.ts`), the empty state's main button is **Start server**. A failed start shows
the reason and the last log lines, with **Ask the agent to fix it**. While a page of a configured server is shown, the
pane's header has **Restart server** (⌥⇧R, also in ⌘K).
