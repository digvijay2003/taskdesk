---
paths:
  - "android/app/src/main/java/dev/taskdesk/mobile/I18n.kt"
  - "ios/Dreamshift/I18n.swift"
  - "scripts/i18n-phone-scan.mjs"
  - "web/i18n.ts"
  - "scripts/i18n-scan.mjs"
  - "web/plural.cases.json"
---

# Counts in words: one plural helper per app

A count in words on the web, the iPhone or Android goes through `plural(one, other, n, vars)` (web/i18n.ts,
I18n.swift, I18n.kt), never a hand-written `n === 1 ? tr("1 …") : tr("{n} …")` branch:

- `plural("1 login", "{n} logins", n)`: `one` for exactly 1, `other` for everything else (0 too); both are tr() keys
  and get {n} filled, more marks as the last argument (`"vault" to v.name`, `["vault": v.name]`).
- Both keys need German, Spanish and French like any tr() key; `scripts/i18n-phone-scan.mjs` reads both literals of a
  `plural(` call (keysUsed), so `web/i18n-phone.test.ts` reports a missing one; on the web `scripts/i18n-scan.mjs`
  does the same for `web/i18n.test.ts` and `web/i18n.es.test.ts`.
- Not for choices that only look like counts: "Start 1 step" vs "Start: {step}", one computer's name vs a list, the
  local browser's title. Those stay an `if`.
- Not inside rules that take their translator as a parameter (StepSub.meta, TurnFold.filesChangedLabel: `tr: ToolTr`,
  shared with the web's feed items and tested with a German one): plural() would call the app's global tr instead.
  The web's plural() takes such a translator as its last argument (`plural(one, other, n, vars, tr)`), so a web rule
  with its own `tr` uses it too; shared/ code that the phones port keeps its branch like the phones.
- The three run the cases of `web/plural.cases.json` (web/i18n.test.ts, I18nTests.swift, I18nTest.kt): change them
  together.
- The rule is English's (1 vs not 1). French takes the singular for 0 as well, and counts of 0 do show (cards,
  sites), so French reads those in the plural: a known gap of the one rule, not a reason for a branch of its own.
