---
paths:
  - "server/mcp.ts"
  - "server/mcpproxy.ts"
  - "server/mcpproxy.test.ts"
  - "server/enginemcp.ts"
  - "server/enginemcp.test.ts"
  - "server/oauthcallback.ts"
  - "server/gatewayroute.ts"
---

The proxy cache lifetime belongs to the lists too. Opening a connection must not extend it. A new cache period starts with empty lists, and a malformed entry is a cache miss. Tests in `server/mcpproxy.test.ts`.

A remote connector that answers 404 for the shared connection's session (it restarted or expired it) gets a new connection and the request once more (`request` in `mcpproxy.ts`, test `server/mcpproxysession.test.ts`).

`server/mcp.ts`: connectors per folder (read from `~/.claude.json`; a folder's `.mcp.json` server counts when it is approved (`enabledMcpjsonServers`, `enableAllProjectMcpServers`) by Claude Code's own trust rule: in `~/.claude.json` or `~/.claude/settings.json`, in a `.claude/settings.local.json` git does not track, and in the checked-in `.claude/settings.json` only when `~/.claude.json` marks the folder (or one above) `hasTrustDialogAccepted`; `disabledMcpjsonServers` counts from every file; tests `server/mcpapprovals.test.ts`); `mcpproxy.ts`: one process per local connector, shared by all sessions. `server/enginemcp.ts`: the same connectors for Codex and Antigravity: `taskServers` in `runner.ts` builds one set for every engine (folder or kit connectors, the server browser, `browser_mac`, `cua_mac`, protected ones); Claude Code takes it in process, the other engines get each server at `/mcp/<task>/<server>` (`engineServers`; Codex over HTTP, agy through the stdio bridge), so a task keeps its tools when it switches provider. An engine may show only some tools of a server (agy loads a few per server and cannot call the rest over ACP), so these engines also get `connectors` (`CALLER`), first in the list: one `call_tool` with a tiny schema (agy shows only tools whose schema is small, about 450 bytes) that reaches every tool of every task connector and the taskdesk tools. Tests `server/enginemcp.test.ts`. `server/oauthcallback.ts`: finishes a connector's browser sign-in when the browser runs on another device.

Every Taskdesk server requires the task token on the local engine MCP route. Codex passes it in an environment-backed header, and the ACP bridge passes it in its environment. A desktop service with one person still accepts its existing loopback clients. Away agents use their separate turn token.

When a turn ends or is replaced, its engine links release pending requests with the connector-closed error, including calls still waiting for the SDK server to connect. A late connection must never dispatch those calls.
`server/gatewayroute.ts`: `/gateway/u/<person>/(connectors|mcp/<name>)` on the web port forwards to the caller's own kit gateway on loopback (the Taskdesk network's way to it from the computer, `handleGateway`: allowed Host, else 404; the gateway still checks its key). The kit uses it only when the computer does not reach the server over Tailscale, and sends the key to the app's proxy port only while that app runs (`mayCall` in `kit/lib/meshlive.mjs`). Tests `server/gatewayroute.test.ts` (end to end with the real `allowedHost`).

Shared server: the connector routes (`routes/connectors.ts`) change a person's connectors, keys, sign-ins and folder rules only for the person (`byAgent` gets 403, like the level route in `logins.ts`); an agent reads them and uses `taskdesk` in its own shell (test `server/connectoragent.test.ts`). `POST /api/oauth-callback` (`finishCallback`) is the person's only and opens only a localhost address with a `code` or `error` (test `server/oauthcallbackroute.test.ts`).

See also (notes that name the same files; read them before you change shared rules): `taskdesk-network-mesh`.

`connectors.call_tool` (`server/enginemcp.ts`, for Codex, Antigravity and the agent loop) sends a call on only with `tool` as text and `arguments` as an object (or none): the guards (`unwrapCallTool` in `kit/lib/pretool.mjs`) check the target in that form, so anything else is refused before it goes out (`server/enginemcp.test.ts`).
