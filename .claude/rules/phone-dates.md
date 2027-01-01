---
paths:
  - "android/app/src/main/java/dev/taskdesk/mobile/DateText.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/RemindTimes.kt"
  - "android/app/src/main/java/dev/taskdesk/mobile/TodoRules.kt"
  - "ios/Dreamshift/DateText.swift"
  - "ios/Dreamshift/Todos.swift"
  - "web/dayyear.ts"
  - "web/datetext.cases.json"
  - "web/todos.ts"
---

# Dates: one rule for the web and the phones

Every day or date a person reads goes through one helper per app, in the app's language, never a format of its own:
`web/dayyear.ts` on the web (`dayText`, `weekdayText`, `clockText`, `stampText`; `dayMonth` in `web/ago.ts` is
`dayText` with the year rule), `DateText` on the iPhone (ios/Dreamshift/DateText.swift, `L10n.shared.locale`) and on
Android (android/…/DateText.kt, `I18n.localeOf`). The three run the cases of `web/datetext.cases.json`
(web/dayyear.test.ts, DateTextTests.swift, DateTextTest.kt): change them together. What each writes in each language
is in those cases, not here.

- `day(d, year)`: the day and the short month, with the year when asked (pass `year != now's year` for "the year only
  when it is another").
- `weekday(d)`: the short weekday as it stands alone.
- `stamp(at, now)`: the time today, the weekday and time within six days before or after, else the day and time (with
  the year in another year). For times that can be weeks away: a Bot's next run and first check, an old list, a call
  log, a code's or a copy's time, an issue's activity. A zone can be given (a Bot's first check is in the Bot's own
  zone).
- iPhone `time(d)`, web `clockText`: the 24-hour clock in every language.

Built on them: the to-do label (`dueLabel` on the web, `TodoRules.label` on the phones), the reminder text (Android
`RemindTimes.text`, iPhone `RemindTime.text`), a scheduled job's next run (web `nextRunText`, the Scheduled row), the
activity time, the Usage day read-out, an account's sign-in end. The locale is the language's from
`shared/i18n/languages.json` on all three (en-GB in English): the web passes `langLocale()`, never `uiLocale()` (the
system's format in English), to these helpers and to `dayMonth`, `dayAndTime` and `resetDay` in `web/ago.ts`.
Exact moments in a tooltip (the full date and time), numeric dates and month names are other shapes and stay with the
platform's own formatter.
