---
paths:
  - "server/tasklist.ts"
  - "web/tasksync.ts"
  - "server/tasklist.test.ts"
  - "web/tasksync.test.ts"
  - "ios/Taskdesk/Store.swift"
---

`server/tasklist.ts`: the task list as every app loads it. `GET /api/tasks?archived=none` (web, phone listener) is the list without the archive (`inActiveList`: open tasks, plus archived ones still shown elsewhere: a workflow's, a Bot, open to-dos, archived in the last day) and without the session details only the open task reads (`HEAVY` in `web/tasksync.ts`: slash commands, connectors, subagents), sent by `jsonCached` in `routes/router.ts` (gzip, an ETag, `304` for an unchanged list; the phones' 4-second poll sends `If-None-Match`, a browser revalidates by itself). The archive comes in pages as the person scrolls (`GET /api/tasks/archive?before=&limit=&q=`, `archivePage`, a cursor, newest first; the web's search in the Archive asks it too); the web loads the open task in full (`GET /api/tasks/<id>`). `GET /api/tasks` without the parameter is the whole (slim) list for older apps and agents. Merge rules: `mergeLoaded`/`mergeSome` in `web/tasksync.ts`, iPhone `Store.mergeLoaded`/`mergeSome`, Android `TaskListMerge` (change them together). The iPhone keeps the last list on disk (`ListCache` in `ios/Taskdesk/Store.swift`, Caches, one list for the paired Taskdesk, with the time it was last current), so the app opens on it; while no new list has come in it says how old it is (`Store.staleSince`, `StaleNote`) or shows shadow rows (`Store.shadowing`), and offline it is view only (`OfflineNote`). Android's saved list from before also shows view only until the first load. Tests `server/tasklist.test.ts`, `web/tasksync.test.ts`, iOS `TaskListMergeTests`, Android `TaskListMergeTest`.

See also (notes that name the same files; read them before you change shared rules): `web-misc`.
