---
paths:
  - "server/stack.ts"
  - "server/stackflow.ts"
  - "server/tools.ts"
  - "server/cardqa.ts"
  - "server/cardqaflow.ts"
  - "web/CardQA.tsx"
  - "web/stack.ts"
  - "web/Stack.tsx"
  - "ios/Taskdesk/Stack.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/Stack.kt"
---

Decision stack (docs/cards.md "Decision stack"): the `decisions` tool (`server/tools.ts`) puts many prepared decisions up as one `stack` event; the pure rules (add, update, withdraw, order, status, pick with `rev`, undo, when picks go out) are `server/stack.ts`, the effects (the event, the 5 s grace and bundling, `Task.stackDue` across restarts, the message to the agent through runner.ts `send` as a system message, `stackUnfinished` for report_done) `server/stackflow.ts`. `flushStacks` sets the timer for the picks still waiting before it awaits `send`, which can take the agent's whole turn: a pick made in that turn sets its own timer, and a `scheduleFlush` after the send with the old `now` would push it back by the turn (#2817). The person picks with `stack-pick` / `stack-undo` (`routes/tasks.ts`, never an agent; the phone listener allows both). A waiting stack makes `Task.asking` true (`waitsOnCard` in `store.ts`), so `web/view.ts` needs no change; a turn that ends while cards wait skips the orchestrator (`stackWaitsIn` in `runner.ts`). The stack is not "one open card": `ask_user` never closes it. Cards may carry `media` + `captions` (before and after; validated in the tool like ask_user media) and `qa`, the person's questions (`stack-ask`) with the agent's `card_answer` answers (`server/cardqa.ts`, `server/cardqaflow.ts`; docs/cards.md "Questions on a card"); a card with an open question waits at the end of the queue (`queueOf`). Tests `server/stack.test.ts`, `server/stackflow.test.ts`, `server/cardqa.test.ts`.

See also: `cards-web`, `cards-iphone`, `questions-plain-answers`.
