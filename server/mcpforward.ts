// The end of an SSH place's reverse forward on this machine (places.ts remoteAgent): a unix socket of one turn, in a
// folder only the service can open, that serves exactly one task's MCP endpoints (`/mcp/<task>` and
// `/mcp/<task>/<connector>`) and nothing else, each call with that turn's own token (a missing or old one is refused,
// also on a single-user Dreamshift). Never the service's own port: a process on the SSH machine that reaches the socket
// there must not reach the rest of the API. Also answers `GET /ping` (204) for the remote watcher's liveness check.
// Closed when the turn's SSH ends.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { DATA_DIR } from "./store.ts";
import { MCP_TOKEN_HEADER, tokenEq } from "./authz.ts";
import { mcpDispatch } from "./mcpdispatch.ts";
import { readCapped } from "./routes/router.ts";

const MAX_BODY = 8 << 20;

export type McpForward = { path: string; token: string; close: () => void };

// No turn on an SSH place outlives the service (never under the relay): sockets a crash left behind go at startup.
fs.rmSync(path.join(DATA_DIR, 'fwd'), { recursive: true, force: true });

/** Opens the socket and a fresh per-turn token for `taskId`. `dir`: where (tests); else `<data>/fwd`, 0700. */
export async function openMcpForward(
  taskId: string,
  dir = path.join(DATA_DIR, "fwd"),
): Promise<McpForward> {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const token = randomBytes(32).toString("base64url");
  const file = path.join(
    dir,
    `${taskId.replace(/[^A-Za-z0-9_-]/g, "")}-${randomBytes(6).toString("hex")}.sock`,
  );
  const server = http.createServer((req, res) => {
    const send = (code: number, body?: unknown) => {
      res.writeHead(
        code,
        body === undefined ? {} : { "content-type": "application/json" },
      );
      res.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/ping") return send(204);
    const m = /^\/mcp\/([^/?#]+)(?:\/([^/?#]+))?$/.exec(req.url ?? "");
    if (!m || m[1] !== taskId) return send(404, { error: "Not found" });
    if (req.method !== "POST") return send(405);
    if (!tokenEq(token, req.headers[MCP_TOKEN_HEADER]))
      return send(403, { error: "Forbidden: wrong or missing task token." });
    let connector = "";
    try {
      connector = decodeURIComponent(m[2] ?? "");
    } catch {
      return send(400, { error: "Bad connector name" });
    }
    const dispatch = mcpDispatch();
    if (!dispatch) return send(503, { error: "Dreamshift is starting." });
    // Over the limit: a 413 the agent's client sees (router.ts readCapped); a connection that drops mid-body: nothing.
    void readCapped(req, res, MAX_BODY, "The request is too large.").then((raw) => {
      if (!raw) return;
      let body: unknown;
      try {
        body = JSON.parse(raw.toString("utf8"));
      } catch (e) {
        return send(400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: (e as Error).message },
        });
      }
      dispatch(taskId, connector, body).then(
        (out) => (out === null ? send(202) : send(200, out)),
        (e) =>
          send(500, {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32000, message: (e as Error).message },
          }),
      );
    }, () => {});
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(file, () => resolve());
  });
  fs.chmodSync(file, 0o600);
  let closed = false;
  return {
    path: file,
    token,
    close: () => {
      if (closed) return;
      closed = true;
      server.close();
      server.closeAllConnections();
      fs.rmSync(file, { force: true });
    },
  };
}
