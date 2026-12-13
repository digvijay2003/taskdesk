---
paths:
  - "web/unread.ts"
  - "web/SessionMenu.tsx"
  - "ios/Taskdesk/Unread.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/Unread.kt"
---

Unread and the row menu (`web/unread.ts`, tested; `web/SessionMenu.tsx`): `Task.seen[person]` is when the person last looked at a task (-1: marked unread; the `seen` action, `POST /api/tasks/:id/seen {unread}`); a task with news (`viewAt`) newer than that (a working task too) shows its title in bold; the open task is marked seen at once. Right-click on a session row: mark read/unread, pin, rename, move to folder, archive, delete (rename and delete ask inside the menu). On hover a row shows Archive (E), Later (H) and the menu's ⋯ button; an archived row shows Unarchive (E) and ⋯ instead (#1549), and unarchiving the open chat from there (`archiveRow`) goes on to its neighbour in Archive like E does. The working wave of the status icon runs on one clock (web: `startTime = 0` on the document timeline in `RowMark`; iPhone `RowWave`, Android `rowWave`: wall clock), so all rows wave in step. The phone apps have it too: bold titles (iPhone `Unread.swift`, Android `Unread.kt`, the same rule) and Mark as read/unread in a row's long-press menu (the phone listener allows the `seen` action); opening a task marks it seen, and so does its news while its chat stays open (iPhone: the chat's poll; Android: every list load, `Unread.seeOpen`, not for one marked unread right there; #1106). They have no rename, move-to-folder or delete in that menu yet. Pin and unpin change the row at once on every client (the web sets `pins` before the call and puts them back when it fails).
