---
paths:
  - "web/Chat.tsx"
  - "web/App.tsx"
---

Smooth typing, scrolling and streaming in the desktop app's (web) chat. The phone apps' rules are in `mobile-smooth`.

- The chat's rows are one `useMemo` (`rowsEl` in `Chat.tsx`) over everything they read; typing (the draft is Chat state), the Working line's clock and streamed text do not draw them again (a keystroke in a chat of 200 messages went from about 20 ms to 1 ms). The rows call their actions through `stable` (`RowActions`), which calls the newest version (`latest`), so a row drawn earlier never runs an old one. A new value a row shows goes into `rowsEl`'s dependencies; a new action goes into `RowActions`, `latest` and `stable`.
- The Working line's clock ticks in its own component (`Ticking`), not in Chat's state.
- Streamed text (`delta`) is kept in a ref in `App.tsx` (`streams`) and draws only for the open task, at most once a frame (`showStream`): before, every delta of every working task re-rendered the whole app.
