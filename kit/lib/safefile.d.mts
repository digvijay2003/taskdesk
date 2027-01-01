// Types for safefile.mjs (the service imports it through server/safefile.ts, the kit directly).
export type Opened = { fd: number; /** The real path of what was opened. */ real: string; size: number; uid: number };

export type SafeOpts = {
  /** The file must really be one of these (real paths) or below one. Missing: anywhere. */
  roots?: string[];
  /** The file must belong to this uid (the person whose file it should be). */
  uid?: number;
  /** Larger files are refused. */
  maxBytes?: number;
};

/** The most of a repository's file the service reads (instructions are cut there, settings over it are left out). */
export const REPO_FILE_MAX: number;
/** The most of the person's own settings file the service reads: far above any real one. */
export const OWN_FILE_MAX: number;
/** Whether `file` is `root` or below it. */
export function isInside(root: string, file: string): boolean;
/** Opens `file` for reading the safe way, or null when it is missing, not a regular file, a link at its end, outside
 *  `roots`, someone else's or too large. Close the fd (`fs.closeSync`) when done. */
export function openSafe(file: string, opts?: SafeOpts): Opened | null;
/** Opens `file` with `flags` for a tool on any path the agent names: links followed, never waiting, a file or a folder
 *  only (else throws "<file> is not a regular file."; Node's own error for a missing or unreadable file). Close the fd
 *  when done. */
export function openNoWait(file: string, flags: number): { fd: number; size: number };
/** At most `max` bytes from an open fd and whether more follow; reads to the end rather than trusting `size`. */
export function readUpTo(fd: number, max: number, size?: number): { bytes: Buffer<ArrayBuffer>; more: boolean };
/** The bytes of `file`, opened with `openSafe` (never more than `maxBytes`); null when it may not be read. */
export function readSafe(file: string, opts?: SafeOpts): Buffer<ArrayBuffer> | null;
/** The text of `file` (utf8), opened with `openSafe`; null when it may not be read. */
export function readTextSafe(file: string, opts?: SafeOpts): string | null;
/** The start of `file` as text, at most `bytes` of it (a character the end cuts through is left out); null when it may
 *  not be read. */
export function readTextHead(file: string, bytes: number, opts?: SafeOpts): string | null;
/** A settings file or .mcp.json as JSON, at most `maxBytes` (default REPO_FILE_MAX); null when it is missing or cannot
 *  be used, with one log line per file and reason when it is there but not read. */
export function readJsonFile(file: string, maxBytes?: number): unknown;
