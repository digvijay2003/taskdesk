/** Every `@path` import of a CLAUDE.md text with its 0-based line and whether the line is only this import: anywhere in prose, none in code or quotes. */
export function importRefs(text: string): { ref: string; line: number; alone: boolean }[];
/** The existing file an import of `from` names (`~/` from `home`, relative from `from`'s folder, trailing punctuation dropped), or null. */
export function importTarget(ref: string, from: string, home: string): string | null;
