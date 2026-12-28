---
paths:
  - "web/Dividers.tsx"
  - "web/panes.ts"
  - "web/fold.ts"
  - "web/fold.test.ts"
  - "web/HeadMenu.tsx"
  - "web/Artifact.tsx"
  - "web/css/right-panel.css"
  - "web/css/chat-details.css"
  - "web/css/sidebar-toggle.css"
---

Column widths on the web and in the desktop app: the sidebar, the chat, the Details panel and the preview pane (local browser, server browser, files, changes, terminal, side chat) are dragged at their dividers (`web/Dividers.tsx`, limits in `web/panes.ts`, kept in localStorage as `paneW:side|panel|pane`, CSS `--side-w`, `--panel-w`, `--pane-w`). Nothing may break at either end of a divider: no text over other text, every button reachable.

The sidebar's divider also hides the sidebar: a click without a drag (under 3 px of movement) or ↵ while it has the focus runs the same action as ⌘B and the button top left (`toggleSide`); its tooltip says so, and it has no double-click reset (⌘K › Reset column widths resets it). Web and desktop only: the phone apps have no sidebar edge to click, so there is nothing to match there.

- The chat column always keeps `CHAT_MIN` (360px): every other track of the `.app` grid is `minmax(0, …)` and the chat `minmax(min(360px, …), 1fr)`, also in the 1180/980px rules (a kept wide `--pane-w` once squeezed the chat to 0 there). A new grid layout follows the same pattern.
- A panel with its own default width sets `--panel-default`, never `--panel-w` (that is the dragged width; setting it made the Details divider do nothing). The Details bento panel turns into one column under 330px (`@container bento`).
- Toolbars that hold more buttons than fit fold the rest into a "…" menu (`HeadMenu`, the same as the chat head's): `foldLevel` in `web/fold.ts` (tested) decides from the bar's width (`useWidth`) how many groups fold; the local browser's bar (`Artifact.tsx`) folds Home/Copy/Reload/Open first, then Pick and Screenshot, while a button that is on (picking, screenshot mode) stays out. Back, Forward and the address field never fold.
- Titles shrink with an ellipsis (`.chat-title .title-btn` `flex-shrink: 1`); tabs scroll sideways; a narrow sidebar (`@container side` under 250px) drops the Chats/Bots icons, keeps the names and counts.
- Check: open a chat with each preview at the smallest and largest widths of every divider (also at window widths 1500, 1100 and 800) and look at the headers, toolbars, cards and composer.
