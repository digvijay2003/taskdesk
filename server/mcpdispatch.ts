// How an MCP message for a task's endpoint is answered (its tools, one of its connectors), outside the service's own
// HTTP port: index.ts registers its dispatcher (the same as /mcp/<task>); the computer channel (macchannel.ts `mcp`)
// and an SSH place's forward (mcpforward.ts) use it.
export type McpDispatch = (
  taskId: string,
  connector: string,
  body: unknown,
) => Promise<unknown>;
let current: McpDispatch | null = null;
export const setMcpDispatch = (fn: McpDispatch) => void (current = fn);
export const mcpDispatch = (): McpDispatch | null => current;
