---
paths:
  - "server/serversecurity.ts"
  - "scripts/server/secure.sh"
  - "scripts/server/harden.sh"
  - "scripts/server/secure.mjs"
  - "server/serversecurity.test.ts"
  - "scripts/server-secure.test.mjs"
  - "scripts/doctor-server.test.mjs"
---

Server security (`server/serversecurity.ts`, `/api/server-security` in `routes/update.ts`, setup item `security`; admins): like the updates, the service leaves one word (`check`, `apply`, `apply-close-ssh`, `undo`) in `<data>/security/request`, `deploy/taskdesk-security.{path,service}` run `scripts/server/secure.sh` as root: `harden.sh` (firewall, automatic security updates, SSH keys only, fail2ban while SSH is public), public SSH closed on Tailscale or the Taskdesk network after the private way in is checked (Tailscale: Tailscale SSH or sshd on all addresses; Taskdesk network: mesh node up, TCP 22 served to 127.0.0.1:22, sshd listening, and an authorized key; a firewall backup and a 10-min timer, `revert`, that restores it and opens public SSH again unless an SSH login from the private network shows in sshd's journal or the person confirms, `confirm`; closing SSH, `undo` and `confirm` are the person's click only: an agent asking gets a proposal card, kind `security`), A server with the Taskdesk network set up (`TASKDESK_MESH_CONTROL` in /etc/taskdesk/env) and Tailscale not up counts as the Taskdesk network even without `/etc/taskdesk/network` = mesh (`network` in secure.sh, `mesh_way_in` in harden.sh; a shell from 127.0.0.1 counts as the mesh way in when its node serves TCP 22; run for real in bash in `scripts/server-secure.test.mjs`); `scripts/doctor-server.sh` checks Headscale, the mesh node and its SSH forward and calls a missing Tailscale fine there (`scripts/doctor-server.test.mjs`). Then `scripts/server/secure.mjs` audits every listening port against ufw (on the Taskdesk network the public ones are Headscale's 443/tcp + 3478/udp, the node's 41642/udp, published pages' 8443/tcp and the sign-in address's 8444/tcp, `TASKDESK_SIGNIN_PORT`, which harden.sh allows when mesh.sh set it; that listener serves only sign-ins coming back, `connectors-logins`) into `/var/lib/taskdesk-security/status.json`. Tests `server/serversecurity.test.ts`, `scripts/server-secure.test.mjs`.
