---
paths:
  - "web/setupflow.ts"
  - "web/setupflow.cases.json"
  - "web/setupflow.test.ts"
  - "web/Onboarding.tsx"
  - "web/ServerWizard.tsx"
  - "scripts/setup-flow-doc.mjs"
  - "ios/Dreamshift/SetupFlow.swift"
  - "ios/Dreamshift/OnboardingView.swift"
  - "ios/Dreamshift/CreateServerViews.swift"
  - "ios/DreamshiftTests/SetupFlowTests.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/setup/**"
  - "android/app/src/test/java/dev/taskdesk/mobile/setup/SetupFlowTest.kt"
---

One first-time setup for every app (TAS-279): the desktop app, the browser, the iPhone and Android run the same setup wizard, `web/setupflow.ts` (its screens, edges, Back, phases; `docs/setup-flow.md` is made from it). The desktop wizard is the basis.

- **The source is `web/setupflow.ts`; `web/setupflow.cases.json` is made from it** (`node scripts/setup-flow-doc.mjs` writes it with the doc; `web/setupflow.test.ts` fails when it is stale). It holds every screen (id, code, phase, title, main button, `optional`, `phone`: on the phones at all, `words`: the other words the screen shows), the phases, the phone's context (`PHONE`: no keyboard, nothing of this computer) and every path a phone can take, before and after the join: each step's answers, the screen it leads to, where Back goes from there (`null`: none, behind a rent or a connect), the hosting company (S3, S4, S7) and the phase bar.
- **The phones carry a copy of the flow**: `ios/Dreamshift/SetupFlow.swift` and `android/app/src/main/java/dev/taskdesk/mobile/setup/SetupFlow.kt` (screens with title and main button, edges, `shown`, begin, forward, back, company, the phase bar). `ios/DreamshiftTests/SetupFlowTests.swift` and `android/app/src/test/java/dev/taskdesk/mobile/setup/SetupFlowTest.kt` replay every path of the cases file and check the screens, titles, main buttons and that every word shows in their setup views (`tr("…")`).
- **A change to the wizard changes the web, the iPhone and Android in the same PR**: a new screen, edge, title or word fails the phone tests until both follow. German: the web's in `web/i18n/de/`, the phones' in `ios/Dreamshift/i18n/i18n-de-setup.json` and `android/app/src/main/assets/i18n/de-setup.json` (the same German as the web).
- **A phone leaves a screen or answer out only with a reason** in `PHONE_WHY` (the practice: no keyboard; only this computer; bring, computer use and the macOS permissions: a computer; ChatGPT and Gemini: a terminal sign-in), and a phone-only addition says why there too (the demo, the QR scan on J1). `web/setupflow.test.ts` fails on a screen the phones do not show without one.
- The server's tour (`server/onboarding.ts`) is the same for all: the phones register hello, use, model, github, intro; P1 answers hello and use, as on the desktop.
