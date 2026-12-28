---
paths:
  - "web/copyline.ts"
  - "web/md.tsx"
  - "ios/Dreamshift/Markdown.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/Markdown.kt"
  - "web/copyline.cases.json"
---

Copy lines: a paragraph or list item that is only \`inline code\` (plus an optional "(note)") is text the person copies, shown as its own tinted line with a Copy button on the right, in messages and cards (`web/copyline.ts` the rule, `toCopyLine` in `web/md.tsx`; iPhone `CopyLine`/`CopyLineView` in `ios/Dreamshift/Markdown.swift`; Android `Md.copyLine`/`CopyLineRow` in `ui/Markdown.kt`); all three run `web/copyline.cases.json`. The agents are told to write text to copy that way (`agentAppend` in `server/prompts.ts`).
