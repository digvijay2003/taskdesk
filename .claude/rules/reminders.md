---
paths:
  - "web/when.ts"
  - "server/remind.test.ts"
  - "server/asking.test.ts"
---

Reminders from cards: the cards have no reminder row of their own (removed; H or the menu sets a reminder). The agent can add its own reminder: a `kind: "remind"` next step (report_done) or option (ask_user) with `at` (`remindAtOf` in `web/when.ts`, shared with the server) and an optional `reply`. `POST /api/tasks/:id/remind` takes `until`, or `step` / `askId`+`option` (`resolveRemind` in `routes/tasks.ts`). Time zone (#949): words in `at` ("tomorrow 9:00") are the person's wall-clock time. The web reads them in the browser's zone for the chip, toast and tooltip and sends that `until` along with `step` / `askId`+`option`; `resolveRemind` keeps it for words, re-reads relative and ISO `at` itself (they count from the click), and falls back to the server's zone only when a click sends no `until` (Android, `/next`, the API) or `until: 0` (the iPhone, for words it cannot read itself). The web also sends `tz`, so the activity row names the time in that zone (`remindLabel`); the reply waits in `task.remindThen` and `fireReminders` (runner.ts) sends it to the agent when it is due, else the task only comes back. A card that opens, a result or an error that comes while a task waits in Later ends the reminder and brings it back to Needs you (`syncAsking` and `updateTask` in `store.ts`; one already there when it was put away keeps it in Later). Tests `server/remind.test.ts`, `server/asking.test.ts`.
