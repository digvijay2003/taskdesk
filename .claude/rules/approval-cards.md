---
paths:
  - "server/approval.ts"
  - "web/approval.ts"
  - "electron/approval.cjs"
  - "ios/Dreamshift/Dock.swift"
---

Approval cards (passkey OKs on another site's page, e.g. a production guard): `approval` on ask_user, `server/approval.ts` (checks, the `check` poller run from `startTimers` in `runner.ts`), web `web/approval.ts` (popup) + the box in `Dock.tsx`, Mac app `electron/approval.cjs` (a small Chrome app window), iPhone `ApprovalButton` in `ios/Dreamshift/Dock.swift` (Safari sheet). Spec: docs/cards.md, "Approval cards". "Not this machine" is `isThisMachine` of `kit/lib/localaddr.mjs` (the server's check); the desktop app, which ships only electron/, has its port in `electron/thismachine.cjs`, and both run the cases of `web/localaddr.cases.json` (`kit/test/localaddr.test.mjs`, `electron/thismachine.test.cjs`).

See also (notes that name the same files; read them before you change shared rules): `cards-iphone`.
