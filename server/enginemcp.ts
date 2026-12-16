// The connectors of a task for engines that are not the Claude Agent SDK (Codex, Google Antigravity).
//
// A Claude Code session gets its connectors as in-process SDK servers (mcpproxy.ts: the server browser, cua_mac, the
// kit's connectors, the protected ones). Codex and agy run as their own processes and only take MCP servers they can
// reach themselves, so Taskdesk serves the same SDK servers over HTTP at /mcp/<task>/<server> (index.ts, with the
// task's token). One registered set per task, replaced at every turn: every engine sees the same tools, and a task
// keeps them when it switches provider.

import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
type Answer = { jsonrpc: '2.0'; id: string | number | null; result?: unknown; error?: { code: number; message: string; data?: unknown } };
/** An in-process MCP server as the Claude Agent SDK takes it (`{ type: 'sdk', name, instance }`). */
export type SdkServer = { type?: string; name?: string; instance: { connect(t: Transport): Promise<void> } };

/** A connected in-memory link to one SDK server: requests go in with an id of our own, answers come back by it. */
class Link implements Transport {
  onmessage?: (m: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (e: Error) => void;
  private next = 1;
  private readonly waiting = new Map<number, (a: Answer) => void>();
  private closed = false;
  private finishConnecting!: () => void;
  private readonly ready: Promise<void>;
  constructor(server: SdkServer) {
    // A turn can end while connect is still pending. Release its callers even if it never finishes.
    const stopped = new Promise<void>((resolve) => (this.finishConnecting = resolve));
    this.ready = Promise.race([server.instance.connect(this), stopped]);
  }
  async start() {}
  async close() {
    this.closed = true;
    this.finishConnecting();
    for (const [, done] of this.waiting) done({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Taskdesk: the connector closed.' } });
    this.waiting.clear();
  }
  /** Answers from the server. */
  async send(m: JSONRPCMessage) {
    const id = (m as { id?: unknown }).id;
    if (typeof id !== 'number') return; // notifications and requests from the server: not passed on over plain HTTP
    const done = this.waiting.get(id);
    if (!done) return;
    this.waiting.delete(id);
    done(m as unknown as Answer);
  }
  async request(msg: Rpc): Promise<Answer> {
    await this.ready;
    if (this.closed) return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32000, message: 'Taskdesk: the connector closed.' } };
    const id = this.next++;
    const out = new Promise<Answer>((resolve) => this.waiting.set(id, resolve));
    this.onmessage?.({ jsonrpc: '2.0', id, method: msg.method ?? '', ...(msg.params ? { params: msg.params } : {}) } as JSONRPCMessage);
    const a = await out;
    return { ...a, id: msg.id ?? null };
  }
}

const sets = new Map<string, Map<string, Link>>();
/** The turn that registered a task's set: a turn's end drops only its own set, never a newer turn's. */
const owners = new Map<string, object>();

/** The connectors of a task's turn (replaces the earlier set). Names are what the engine shows as the server. */
export function registerEngineServers(taskId: string, servers: Record<string, SdkServer>, owner?: object): string[] {
  dropEngineServers(taskId);
  const links = new Map<string, Link>();
  for (const [name, s] of Object.entries(servers)) if (s && typeof s === 'object' && s.instance) links.set(name, new Link(s));
  sets.set(taskId, links);
  if (owner) owners.set(taskId, owner);
  return [...links.keys()];
}

/**
 * The turn ended: its connectors go (the upstream processes stay shared in mcpproxy.ts). With `owner` only when that
 * turn's set is still the task's: a newer turn of the task can start while the old one ends (a message right after a
 * phone approval), and its connectors must stay.
 */
export function dropEngineServers(taskId: string, owner?: object) {
  if (owner && owners.get(taskId) !== owner) return;
  const old = sets.get(taskId);
  sets.delete(taskId);
  owners.delete(taskId);
  for (const l of old?.values() ?? []) void l.close();
}

export function engineServerNames(taskId: string): string[] {
  return [...(sets.get(taskId)?.keys() ?? [])];
}

/**
 * `connectors`: two small tools that reach every tool of every connector of the task. An engine may show only part of
 * a server's tools (agy loads a few per server and has no way to call the rest over ACP); with these the agent can
 * still list and call all of them.
 */
export const CALLER = 'connectors';
// One tool with a tiny schema: agy shows only MCP tools whose schema is small (about 450 bytes in a live session).
const CALLER_TOOLS = [
  {
    name: 'call_tool',
    description: 'Call any tool of a connector of this chat. Without tool: list its tools.',
    inputSchema: { type: 'object', properties: { server: { type: 'string' }, tool: { type: 'string' }, arguments: { type: 'object' } }, required: ['server'] },
  },
];

/** The taskdesk tools' own handler (handleMcp in runner.ts), set at startup; enginemcp.ts does not import runner.ts. */
let taskdeskHandler: ((taskId: string, msg: Rpc) => Promise<unknown>) | null = null;
export function setTaskdeskHandler(h: (taskId: string, msg: Rpc) => Promise<unknown>) {
  taskdeskHandler = h;
}

async function callerAnswer(taskId: string, msg: Rpc): Promise<Answer> {
  const id = msg.id ?? null;
  const ok = (result: unknown): Answer => ({ jsonrpc: '2.0', id, result });
  const text = (t: string, isError = false) => ok({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
  if (msg.method === 'initialize') return ok({ protocolVersion: (msg.params?.protocolVersion as string) ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: CALLER, version: '1' } });
  if (msg.method === 'ping') return ok({});
  if (msg.method === 'tools/list') return ok({ tools: CALLER_TOOLS });
  if (msg.method !== 'tools/call') return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  const p = (msg.params ?? {}) as { name?: string; arguments?: { server?: string; tool?: string; query?: string; arguments?: Record<string, unknown> } };
  const a = p.arguments ?? {};
  const links = sets.get(taskId);
  // The taskdesk tools too: agy may not show ask_user or report_done (it shows only a few tools per server).
  const own = a.server === 'taskdesk' && taskdeskHandler ? { request: (m: Rpc) => taskdeskHandler!(taskId, m) as Promise<Answer> } : null;
  const link = own ?? (a.server ? links?.get(a.server) : undefined);
  if (!link) return text(`No connector "${a.server ?? ''}" here. This chat's connectors: ${['taskdesk', ...(links?.keys() ?? [])].join(', ')}.`, true);
  if (p.name === 'list_tools' || (p.name === 'call_tool' && !a.tool)) {
    const r = await link.request({ id: 0, method: 'tools/list' });
    if (r.error) return text(r.error.message, true);
    const q = (a.query ?? '').toLowerCase();
    const tools = ((r.result as { tools?: { name: string; description?: string }[] })?.tools ?? []).filter((t) => !q || t.name.toLowerCase().includes(q) || (t.description ?? '').toLowerCase().includes(q));
    return text(JSON.stringify(tools));
  }
  if (p.name === 'call_tool') {
    // The guards check the target by its name and with `arguments` as an object (unwrapCallTool in
    // kit/lib/pretool.mjs): a name in a list, or JSON as text or a list, would reach a lenient connector without any
    // guard seeing it, so only a text name and an object go out.
    if (typeof a.tool !== 'string') return text('`tool` must be the tool\'s name as text.', true);
    const input: unknown = a.arguments ?? {};
    if (typeof input !== 'object' || Array.isArray(input)) return text('`arguments` must be a JSON object, not text or a list. Call the tool again with an object.', true);
    const r = await link.request({ id: 0, method: 'tools/call', params: { name: a.tool, arguments: input } });
    return r.error ? text(r.error.message, true) : ok(r.result);
  }
  return text(`Unknown tool ${p.name}.`, true);
}

/** One JSON-RPC message for /mcp/<task>/<server>; null for a notification (HTTP 202). */
export async function handleEngineMcp(taskId: string, server: string, msg: Rpc): Promise<Answer | null> {
  if (msg.id === undefined || msg.id === null) return null;
  if (server === CALLER && !sets.get(taskId)?.has(CALLER)) return callerAnswer(taskId, msg);
  const link = sets.get(taskId)?.get(server);
  if (!link) return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Taskdesk: no connector "${server}" in this chat's turn.` } };
  return link.request(msg);
}

/** Which MCP server an agy tool name (`mcp_<server>_<tool>`) belongs to: the longest known server name wins, so a
 *  server with "_" in its name (cua_mac) is not cut at its first "_". */
export function splitMcpTool(name: string, servers: string[]): { server: string; tool: string } | null {
  if (!name.startsWith('mcp_')) return null;
  const rest = name.slice(4);
  const known = [...servers].sort((a, b) => b.length - a.length).find((s) => rest.startsWith(`${s}_`));
  if (known) return { server: known, tool: rest.slice(known.length + 1) };
  const m = /^([^_]+)_(.+)$/.exec(rest);
  return m ? { server: m[1], tool: m[2] } : null;
}
