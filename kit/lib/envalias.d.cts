// Types of envalias.cjs for the server's TypeScript.
export declare const MARK: string;
export declare const OLD: string;
export declare const NEW: string;
export declare function mirrorEnv(env?: Record<string, string | undefined>): string[];
export declare function newName(name: string): string;
export declare function tag(value: string): string;
