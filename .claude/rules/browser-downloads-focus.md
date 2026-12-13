---
paths:
  - "server/browserdownloads.ts"
  - "server/uploadpaths.ts"
  - "server/macfocus.ts"
  - "server/macpointer.ts"
  - "kit/lib/cuabackground.mjs"
  - "server/macfocus.test.ts"
  - "server/macpointer.test.ts"
---

`server/browserdownloads.ts` (server mode): files a page of the server browser downloads (the person or an agent) are saved in one folder per profile; the live view lists them in the downloads chip to save on the person's device or send to the task's agent. Multiplayer: Send to agent names the file's path in a message; `shareUploads` in `server/runner.ts` copies it into the owner's `~/tmp/taskdesk-uploads` like an upload (the owner's Linux user cannot read the service's browser folder), only from the owner's or a writer's own profile folder (`downloadProfile` in `server/uploadpaths.ts`, tested). `server/macfocus.ts`: the Mac's Taskdesk Chrome (`browser_mac`) may be driven over CDP, but `Page.bringToFront` and `Target.activateTarget` are answered without reaching Chrome and new tabs open in the background, so an agent never takes the person's focus. `server/macpointer.ts`: the same for Cua Driver (`cua_mac`): calls that would take the person's real pointer, focus or windows are refused before they reach the Mac (the rule is `kit/lib/cuabackground.mjs`, shared with the kit hook `cua-background`). Tests `macfocus.test.ts`, `macpointer.test.ts`.

See also (notes that name the same files; read them before you change shared rules): `cua-background`.
