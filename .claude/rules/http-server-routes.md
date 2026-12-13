---
paths:
  - "server/index.ts"
  - "server/publictask.ts"
  - "server/publictask.test.ts"
  - "server/unixsocket.ts"
  - "server/unixsocket.test.ts"
  - "scripts/doctor-server.sh"
  - "server/routes/media.ts"
  - "server/places.ts"
  - "server/routes/places.ts"
  - "web/i18n/de/settings.ts"
  - "server/routes/connectors.ts"
  - "server/logins.ts"
  - "server/routes/logins.ts"
  - "web/i18n/de/logins.ts"
  - "server/browser.ts"
  - "server/routes/browser.ts"
  - "server/routes/mac.ts"
  - "server/bots.ts"
  - "server/routes/bots.ts"
  - "server/routes/usage.ts"
  - "server/mesh.ts"
  - "server/routes/mesh.ts"
  - "server/routes/whatsapp.ts"
  - "server/whatsapp.ts"
  - "server/routes/passwords.ts"
  - "server/routes/sitelogins.ts"
  - "server/sitelogins.ts"
  - "server/routes/reports.ts"
  - "server/routes/errors.ts"
  - "web/errors.ts"
  - "server/routes/agents.ts"
  - "server/routes/notify.ts"
  - "web/notify.ts"
  - "server/routes/router.ts"
  - "server/ctx.ts"
---

`server/index.ts`: the HTTP server (only for this app: Host check + `x-taskdesk` header), WebSocket updates, the unix sockets (`TASKDESK_SOCKET`, `TASKDESK_ADMIN_SOCKET`), startup. A socket is never taken over: a socket file another process still accepts on stays (the main socket: the instance exits at once), only a dead one is removed; once a minute the service checks that the file at each path is still the socket it bound (device + inode) and binds it again the same safe way when it is gone or stale (`server/unixsocket.ts`, tests `server/unixsocket.test.ts`). `doctor-server.sh` sends one HTTP request over each socket. The API is in `server/routes/`, one module per topic (`tasks.ts`, `system.ts` with this machine's disk/memory/CPU, folders, keep awake, terminals and dictation, `setup.ts` the setup checklist and GitHub sign-in, `media.ts`, `accounts.ts`, `places.ts`, `settings.ts`, `connectors.ts`, `logins.ts`, `browser.ts`, `mac.ts`, `mobile.ts`, `bots.ts`, `todos.ts`, `usage.ts`, `update.ts` server updates, `mesh.ts` the Taskdesk network, `whatsapp.ts`, `passwords.ts` Taskdesk's own vaults, `sitelogins.ts` website logins from 1Password and other managers, `reports.ts` bug reports, `errors.ts` the window's errors; `agents.ts` and `notify.ts` are empty placeholders); `router.ts` has the router and the shared Host/Origin checks. `server/ctx.ts`: who a request or a task acts for.

See also (notes that name the same files; read them before you change shared rules): `web-push`, `browser-host`, `server-browser`, `computer-channel`, `taskdesk-network-mesh`, `merge-split-proposals`, `github-star`, `website-logins`, `password-manager`, `connectors-logins`, `places-placement`, `messenger-channels`, `whatsapp`, `usage-costs`, `task-list-sync`, `settings`, `store-terminal-env`, `bots`, `client-errors`, `web-misc`, `model-routing`, `bug-reports`.

What of a task leaves the service (`server/publictask.ts`): every JSON answer (`json`, `jsonGz`, `jsonCached`, `jsonCachedBy` in `routes/router.ts`, so also an agent's `api` result), the phone listener's `json` and the WebSocket's live messages go through `toWire`, which drops `INTERNAL_TASK_FIELDS` (today `relay`, whose snapshot holds the task's /mcp token) from every task at any depth. The store and the runner keep them. A new Task field that holds a secret goes into that list; `server/publictask.test.ts` fails on a Task field whose type names a token, secret, password or key and is not in it.
