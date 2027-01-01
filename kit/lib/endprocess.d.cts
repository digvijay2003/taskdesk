// Types of endprocess.cjs for the service (server/*.ts).
/** A child process as far as ending it goes (a ChildProcess, an ACP agent's process). */
export interface Ending {
  pid?: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: (signal?: NodeJS.Signals) => boolean;
  once: (event: 'exit', f: () => void) => unknown;
  off: (event: 'exit', f: () => void) => unknown;
}
/** For tests: the platform, and the `execFile` that runs `taskkill` on Windows. */
export interface GroupOptions {
  platform?: string;
  execFile?: (file: string, args: string[], opts: { windowsHide: boolean }, cb: () => void) => unknown;
}
export function signalGroup(child: { pid?: number; kill?: (signal?: NodeJS.Signals) => boolean }, signal: NodeJS.Signals | 0, opts?: GroupOptions): boolean;
export function endProcess(child: Ending, opts: { graceMs: number; group?: boolean; asked?: boolean } & GroupOptions): Promise<'ended' | 'killed'>;
