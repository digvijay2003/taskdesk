---
paths:
  - "server/macpointer.ts"
  - "kit/lib/cuabackground.mjs"
  - "server/macpointer.test.ts"
---

`server/macpointer.ts`: `cua_mac` and `cua_pc` (Cua Driver on the person's computer) stay in the background: the proxy refuses foreground/desktop calls (rule in `kit/lib/cuabackground.mjs`), adds (Mac only) `PANEL_NOTE` (Open/Save panels in the background: list view, select a row's AXRow, press the panel's Open button; works in Chrome and 1Password, while AXOpen on rows worked only in the Dreamshift app) to the server's instructions and to results where the driver reports AXOpen's -25205 (it may have run) (`withPanelNote`). Tests `server/macpointer.test.ts`.

See also (notes that name the same files; read them before you change shared rules): `browser-downloads-focus`.
