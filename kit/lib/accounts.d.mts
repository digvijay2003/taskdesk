/** What one renewal of a saved login did. */
export type RenewResult = { email: string; ok: boolean; until?: number; err?: string };
/**
 * Renews the saved logins that are not the terminal's live one, under the accounts lock (a switch waits for it; a
 * renewal skips the round, returning []), written only when nothing changed the slot meanwhile. `only`: one account.
 */
export function renewSaved(opts?: { now?: number; force?: boolean; only?: string | null; io?: Record<string, unknown> }): Promise<RenewResult[]>;
