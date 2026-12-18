---
paths:
  - "server/publish.ts"
  - "server/routes/publish.ts"
  - "web/Publish.tsx"
  - "deploy/taskdesk-pages.service"
  - "server/pagesd.ts"
  - "scripts/server/pages.sh"
  - "server/publish.test.ts"
  - "server/pagesd.test.ts"
---

Published pages (like Conductor's Publish; `server/publish.ts`, `server/routes/publish.ts`, `web/Publish.tsx`): Publish in a widget page's full screen makes the page public, by the person's click only (agents get 403). One link per task and page title, `/p/<key>/` the newest and `/p/<key>/v<n>` each version; the same page again adds no version; Unpublish and deleting the task delete every version (`<data>/published/<key>/`). The public side is its own unit, `taskdesk-pages.service` (`server/pagesd.ts`, imports nothing of Dreamshift, sees only the published folder, sandbox CSP), on the server's public address, port 8443 by default, with the Dreamshift network's Let's Encrypt certificate (Headscale keeps 443); `scripts/server/pages.sh` sets it up and `TASKDESK_PUBLISH_URL`, `install-server.sh` keeps it current once set up. Without `TASKDESK_PUBLISH_URL` no Publish button shows. Tests `server/publish.test.ts`, `server/pagesd.test.ts`.
