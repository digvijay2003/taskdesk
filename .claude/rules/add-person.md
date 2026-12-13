---
paths:
  - "server/addperson.ts"
  - "server/routes/peopleadmin.ts"
  - "server/addperson.test.ts"
  - "scripts/server/people-request.sh"
  - "deploy/taskdesk-people.path"
  - "deploy/taskdesk-people.service"
  - "web/People.tsx"
---

Add a person from the app (multiplayer, admin only): Settings › People (`web/People.tsx`, `GET`/`POST /api/people-admin` in `server/routes/peopleadmin.ts`; the person's own click only, agents get 403).

- The service runs unprivileged. `server/addperson.ts` checks the input (`checkNewPerson`) and writes `<data>/people/request.json`; `deploy/taskdesk-people.path` starts `deploy/taskdesk-people.service` (root, oneshot), which runs `scripts/server/people-request.sh`.
- The root script treats the request as untrusted: reads it with `dd iflag=nofollow,nonblock`, deletes it at once, checks every field again, then runs `add-person.sh`, then `TASKDESK_MULTIPLAYER=1 install-server.sh` (the service restarts once; the helper runs in its own unit, so it survives that), and on a Taskdesk network `mesh.sh --join <id> --raw` for the one-time code (30 min).
- Status and invite link come back through `/var/lib/taskdesk-people/status.json` (root-owned; `TASKDESK_PEOPLE_STATUS`), the log in `last.log` next to it; a failed run shows the last log lines.
- The id comes from the name (`idFromName`): ASCII letters, digits and dashes; letters NFKD does not split (ı, ø, æ, ł, đ, þ, ß, …) are spelled first by `spellLetters` (`kit/lib/letters.mjs`, also used by the folder `slug` in `server/folderpick.ts` and the kit's `slug`), so "Akıncı" gives `akinci`, not `ak-nc`.
- On a Taskdesk network the login is `<id>@taskdesk.invalid`; on a Tailscale server the admin types the person's Tailscale login.
- `install-server.sh` installs the path unit (multiplayer only); a server needs one `update-server.sh`/`install-server.sh` run after this change.
- Tests `server/addperson.test.ts` run the real shell script with stand-ins for `add-person.sh`, `install-server.sh` and `mesh.sh`.
