---
paths:
  - "ios/DreamshiftShare/**"
  - "ios/Dreamshift/ShareInbox.swift"
  - "ios/Dreamshift/SharePicker.swift"
  - "web/sharetargets.ts"
---

`ios/DreamshiftShare`: the iPhone's share extension (Android's share target): text, links and files from another app's share sheet go through the App Group to the app (`ios/Dreamshift/ShareInbox.swift`, `Store.takeShared`; taskdesk://share, or the next time the app comes to the front), which opens "Share to…" (`SharePicker.swift`). The extension only hands over (no list there: it has little memory and no session of the app); the picker is the task list's own parts: New task on top, `ViewChips` (Active, Later, Archive, Flows), `WhoFilter` (Mine or Everyone on a shared server), `Store.listed` (the rows the list shows), `TaskRow`, the Bots under Active (`BotRow`, `TaskListView.botGroups`; not the Personal Assistant, it lives in WhatsApp), and a search (`ShareTargets`, web/sharetargets.cases.json, also on Android). A picked session's chat gets the share in its reply box; sending into an archived or reminded task brings it back (the server's reply route). The task's ⋯ menu also has Rename and Model… (`ModelPicker` in `TaskDetailView.swift`, `GET /api/models`, the `model` action), Later has Monday 9:00, Settings links the privacy policy (`Privacy.url`), as on Android.
