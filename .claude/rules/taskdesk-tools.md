---
paths:
  - "server/tools.ts"
  - "server/asks.ts"
---

`server/tools.ts`: the `taskdesk` tools themselves (`ask_user`, `report_done`, `schedule`, `ui`, `run_on_mac`, `read_history`, …). `read_history` (`server/sessionhandover.ts`) lets a session search and paginate through its own full chat history (`events/<chat>.jsonl` + persisted `toolcalls`) safely with bounded output and secret scrubbing. `api_list` + `api` give the agent every button of the app: the calls of `web/api.ts`, run in process as the task's person (`callApi`, all route modules of `index.ts`); a new UI action needs nothing extra as long as it goes through `web/api.ts`. `server/asks.ts`: the state of a question card and its commands (pure, tested). Once each command of a card ran (its last run, success or not), `afterCardCommand` sends the agent all results with exit codes and lets it go on: it answers a card without options, only informs on a card with options; a failure never leaves the card waiting for a rerun. `ask_user` refuses `more`, `multi` or `offer` without `options` with a reason (`needsOptions`, tested in `server/tools.test.ts`): the card used to drop them silently and went up as a bare question, so a smaller model kept putting up cards without choices.

`ask_user` keeps an open card when the same card is asked again (a model that calls it in a loop gets "This card is already shown …"): `sameCard` compares the question, the option labels and what the person acts on (commands with their `cwd` and `where`, form fields, links, `more` pages, a written answer), not the context. A card with another command, field or link replaces the open one as other options do, so the fix of a failed card command goes up (`afterCardCommand` tells the agent to put up a new card). Test: `server/closecards.test.ts`.

See also (notes that name the same files; read them before you change shared rules): `questions-plain-answers`, `cards-iphone`.
