export type ClaudeServer = { type?: string; url?: string; headers?: Record<string, unknown>; headersHelper?: string; command?: string; args?: unknown[]; env?: Record<string, unknown> };
export type WinConnectors = {
  connectors: Record<string, Record<string, unknown>>;
  secrets: Record<string, string>;
  keys: string[];
  signIn: string[];
  stay: string[];
  missing: string[];
  run: Record<string, string[]>;
};
export function plainCommand(command: unknown, args: unknown): { cmd: string; args: string[] };
export function connectorsFromClaude(servers: unknown, opts?: { values?: boolean }): WinConnectors;
export type ClaudeMemoryFile = { dir: string; name: string; mtimeMs: number; content: string };
export function memoryFromClaudeFiles(files: unknown, opts?: { tmp?: string }): { list: unknown; files: Record<string, unknown> };
export const MASK: string;
export const KEYISH: RegExp;
export function keyArg(v: unknown): boolean;
export function sameAsScan(conv: WinConnectors, scan: { names?: string[]; run?: Record<string, string[]>; url?: Record<string, string> } | null | undefined): WinConnectors & { changed: string[] };
