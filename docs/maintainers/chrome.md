# Chrome and the agents: history

For maintainers: how the setup in [../chrome.md](../chrome.md) came about.

- November 2026: the Claude in Chrome extension had its own claude.ai login, separate from Claude Code, so a Claude account switch (`⇧A`) left the extension on the old account until the person signed in again. Dreamshift could only show the Chrome profile and a warning.
- To get rid of that, three ways were researched: Chrome DevTools MCP with `--autoConnect` (needs no account; chosen), Playwright MCP with `--extension`, and Browser MCP (least mature). The first is the default now. `--chrome` in `server/runner.ts` stays for the extension fallback.
