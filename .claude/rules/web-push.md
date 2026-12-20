---
paths:
  - "server/webpush.ts"
  - "server/routes/notify.ts"
  - "web/webpush.ts"
  - "web/public/sw.js"
---

`server/webpush.ts` (+ `routes/notify.ts`, `web/webpush.ts`, `web/public/sw.js`): Web Push for the web UI in a browser, a third kind of device next to APNs and FCM in `push.ts` (same triggers; no library: RFC 8291 encryption and RFC 8292 VAPID with node:crypto). Subscriptions in `<data>/webpush-subs.json`; the VAPID key from `TASKDESK_SECRET_VAPID_PRIVATE_KEY` or made once into `<data>/webpush-vapid.json`. Only the browsers' push services are allowed as endpoints (`endpointAllowed`), and only the person's own request subscribes (never an agent). No silent pushes (Safari drops subscriptions that get them): an opened task closes its notification in the page (`clearShown`). Task pushes (`notifyTask`) and the test push (`POST /api/webpush/test`) read in the app language of the person each browser and phone belongs to, a browser or phone with no person in the owner's (`inLang` in `push.ts`, German in `web/i18n/de/server.ts`).

`noteBody` trims `title` and `body` and keeps the serialized UTF-8 JSON within RFC 8291's single-record limit (`MAX_PLAIN = 3993` bytes), dropping optional fields (and the `answer` button if `answer` is dropped) before shrinking `body` and `title` without splitting surrogate pairs. Test in `server/webpush.test.ts`.

See also (notes that name the same files; read them before you change shared rules): `http-server-routes`, `web-misc`.
