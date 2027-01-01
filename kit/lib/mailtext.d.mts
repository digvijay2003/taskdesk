// Types for mailtext.mjs (the kit's inbox sync, the web and the server's XML readers import it).
export const ENTITIES: Readonly<Record<string, string>>;
export function decodeEntities(t: string, opts?: { invalid?: string }): string;
export function tidyText(t: string): string;
