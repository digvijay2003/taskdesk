---
paths:
  - "web/Settings.tsx"
  - "web/css/settings-apple.css"
  - "web/css/settings-popup.css"
  - "web/css/settings-phone.css"
---

Settings (⌘,), `web/Settings.tsx`: the look of a computer's or phone's own system settings.

- **Where it shows.** Wide screens: a window over the app (`.settings.popup`, `web/css/settings-popup.css`). The app stays visible behind a dimmed backdrop (`.settings-scrim`, stronger in dark mode); esc, the close button or a click on the backdrop closes it. Under 700 px it is full screen with a back link, a list first and then one page (`web/css/settings-phone.css`). "Beside the chat" (⇧⌘,) puts it next to the chat instead.
- **The list.** Your profile card on top (Profile: name, picture, notifications), then groups You, AI, Access, Devices, Taskdesk. Each section has an icon tile in its group's colour (`data-group` on `Tile`, tokens `tile-*` in `design/tokens.json`). Pages inside another (a messenger in Personal assistant, GitHub in Connectors) have a `parent`; tabs of one page (Load in Usage) have `tab`.
- **Rows.** `SetRow` / `SetSwitch`: `tip` and `sub` hide behind an ⓘ (tap or click to open, esc or a click elsewhere closes, an accessible name per row: "More about <label>"). Put what a person must see in `status` (a visible line under the label: a problem, a state) or in a group's `foot` / `SetFoot` (a visible footnote: a warning, privacy). Keep ⓘ texts few: none that only repeats the label.
- **Rarely used** settings go into `SetAdvanced` (a fold at the end of the page).
- Every fixed label still goes into `SETTINGS_INDEX` (`web/settingssearch.ts`, see `settings-search`).
