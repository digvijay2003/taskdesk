import type path from 'node:path';

export type ShellOptions = {
  /** The folder the line starts in. */
  cwd?: string | null;
  /** The home of `~` and a bare `cd`; null: unknown. Default: this process's. */
  home?: string | null;
  /** path.posix for a command that ran on another computer. */
  path?: Pick<typeof path, 'join' | 'resolve' | 'isAbsolute'>;
};
export type ShellCommand = { words: string[]; argv: string[]; plain: string; dir: string | null; from: ShellCommand | null; inside: '' | '$(' | 'sh' };
export function commands(line: string, opts?: ShellOptions): ShellCommand[];
export function folder(dir: string | null, to: string, opts?: ShellOptions): string | null;
export function gitCall(command: Pick<ShellCommand, 'argv' | 'dir'>, opts?: ShellOptions): { sub: string; args: string[]; dir: string | null } | null;
