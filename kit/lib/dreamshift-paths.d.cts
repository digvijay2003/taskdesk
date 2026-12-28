// Types of dreamshift-paths.cjs for the service (server/*.ts).
type Fs = typeof import('node:fs');
export interface Pair { what: string; old: string; new: string }
export interface MoveResult { what: string; old: string; new: string; state: string; result: string; error?: string; notes?: string[] }
export interface MoveOptions { fs?: Fs; platform?: string; now?: Date; env?: Record<string, string | undefined>; dryRun?: boolean; homes?: string[] }
export const LINKS_UNTIL: string;
export function personPairs(home: string): Pair[];
export function serverPairs(root?: string): Pair[];
export function pick(oldPath: string, newPath: string, fsx?: Fs): string;
export function homeDataDir(home?: string, fsx?: Fs): string;
export function configDir(home?: string, fsx?: Fs): string;
export function cacheDir(home?: string, fsx?: Fs): string;
export function shareDir(home?: string, fsx?: Fs): string;
export function inspect(pair: Pair, fsx?: Fs): string;
export function pending(state: string): boolean;
export function moveOne(pair: Pair, opts?: MoveOptions): MoveResult;
export function moveAll(pairs: Pair[], opts?: MoveOptions): { results: MoveResult[]; sessions: string[] };
export function movePerson(home?: string, opts?: MoveOptions): { results: MoveResult[]; sessions: string[] };
export function moveServer(opts?: MoveOptions & { root?: string }): { results: MoveResult[]; sessions: string[] };
export function moveClaudeProjects(home: string, moves: { from: string; to: string }[], opts?: MoveOptions): string[];
export function projectName(p: string): string;
export function treeDiff(a: string, b: string, fsx?: Fs, withOwner?: boolean): string | null;
export function undoOne(pair: Pair, opts?: MoveOptions): MoveResult;
export function describe(r: MoveResult, home?: string | null): string[];
export function cli(argv: string[]): number;
