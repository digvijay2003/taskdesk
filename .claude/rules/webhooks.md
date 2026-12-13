---
paths:
  - "server/webhooks.ts"
  - "server/routes/webhooks.ts"
  - "server/webhooks.test.ts"
  - "web/Webhooks.tsx"
---

Incoming webhooks (Settings › Webhooks, `web/Webhooks.tsx`): per-person secret URLs `POST /webhook/<token>` that start or reply to a task (`server/webhooks.ts`: tokens stored as hashes, rate limit, payload limit, the prompt marks the text untrusted; `server/routes/webhooks.ts`: `/api/webhooks` for the person only, never an agent). The URL's base (`pickWebhookBase`, pure): a public name of `TASKDESK_PUBLIC_HOSTS` first (e.g. a reverse proxy), else the address the page came from. A name only a private network reaches (`privateWebhookHost`: `*.ts.net`, 100.64/10, the server's Taskdesk network name and its control host, localhost) is never called public: the API says `basePublic`/`public: false` and Settings shows that CI cannot reach it and how to put a reverse proxy in front. Tests `server/webhooks.test.ts`.

GitHub, Sentry and Linear post their own JSON: `webhookEvent` reads the sender from its event header, and a body without `text` becomes the task as it is (`eventPayload`: title from the event, action and subject; the JSON without `*_url` API links but `html_url`, cut to `WEBHOOK_MAX_TEXT`; GitHub's form-encoded `payload=` too). GitHub's `ping` gets 200 and starts nothing. Every delivery runs through `idempotent` (`server/idempotency.ts`, keyed `webhook:<id>` with the sender's delivery id or an `Idempotency-Key`), so a redelivery within `KEEP_MS` gets the first answer instead of a second task; the rate limit counts only deliveries that run. Docs: docs/webhooks.md "From GitHub, Sentry or Linear".
