// Types of writeatomic.cjs for the service (server/*.ts).
export interface WriteAtomicOptions {
  /** The exact mode of the file (0o600 for keys and tokens). Without it a file keeps its mode, a new one gets 0o666 less the umask. */
  mode?: number;
  /** The mode of folders it makes. */
  dirMode?: number;
  /** A modification time of its own. */
  mtimeMs?: number | null;
}
export function writeFileAtomic(file: string, data: string | NodeJS.ArrayBufferView, opts?: WriteAtomicOptions): void;
export function writeFileAtomicAsync(file: string, data: string | NodeJS.ArrayBufferView, opts?: WriteAtomicOptions): Promise<void>;
/** Renames `from` over `to`; on Windows a rename a scanner blocks for a moment (EPERM, EBUSY) is tried again (3 tries). */
export interface RenameOptions { platform?: string; rename?: (from: string, to: string) => void }
export function renameOver(from: string, to: string, opts?: RenameOptions): void;
export function renameOverAsync(from: string, to: string, opts?: { platform?: string; rename?: (from: string, to: string) => Promise<void> }): Promise<void>;
/** The writer's pid when `name` is a temp name of writeFileAtomic (`.<name>.<pid>.<12 hex>.tmp`), else null. */
export function tmpPid(name: string): number | null;
export interface SweepOptions { now?: number; ageMs?: number; depth?: number; entries?: number; alive?: (pid: number) => boolean }
/** Removes temp files a killed write left in `dir`: own plain files older than an hour whose writer no longer runs. Returns the removed paths. */
export function sweepTmp(dir: string, opts?: SweepOptions): string[];
