---
paths:
  - "server/webhooks.ts"
  - "server/routes/webhooks.ts"
  - "server/webhooks.test.ts"
  - "web/Webhooks.tsx"
---

Incoming webhooks (Settings › Webhooks, `web/Webhooks.tsx`): per-person secret URLs `POST /webhook/<token>` that start or reply to a task (`server/webhooks.ts`: tokens stored as hashes, rate limit, payload limit, the prompt marks the text untrusted; `server/routes/webhooks.ts`: `/api/webhooks` for the person only, never an agent). The URL's base (`pickWebhookBase`, pure): a public name of `TASKDESK_PUBLIC_HOSTS` first (e.g. a reverse proxy), else the address the page came from. A name only a private network reaches (`privateWebhookHost`: `*.ts.net`, 100.64/10, the server's Taskdesk network name and its control host, localhost) is never called public: the API says `basePublic`/`public: false` and Settings shows that CI cannot reach it and how to put a reverse proxy in front. Tests `server/webhooks.test.ts`.
