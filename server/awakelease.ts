// Keep awake for computer use: a tool process the server runs on this Mac (Cua Driver, the Mac's Chrome tools) holds a
// short lease while it is used. Every request or answer renews it; it ends LEASE_MS after the last one, or when the
// process exits. So the Mac stays awake while an agent works on it and always lets go afterwards, even when the
// process itself lives on (it is shared by every session). Pure: the caller passes the time.

export const LEASE_MS = 60_000;

export class Leases {
  private until = new Map<string, number>();
  /** Renews (or starts) the lease of `id`. True when it was not active before. */
  touch(id: string, now: number, ms = LEASE_MS): boolean {
    const was = (this.until.get(id) ?? 0) > now;
    this.until.set(id, now + ms);
    return !was;
  }
  drop(id: string): boolean {
    return this.until.delete(id);
  }
  /** How many leases hold now. */
  active(now: number): number {
    let n = 0;
    for (const t of this.until.values()) if (t > now) n++;
    return n;
  }
  /** When the next active lease ends (null: none holds). */
  nextEnd(now: number): number | null {
    let next: number | null = null;
    for (const t of this.until.values()) if (t > now && (next === null || t < next)) next = t;
    return next;
  }
}

/** Why the Mac stays awake now, by the person's switches (settings: keepAwake, awakeServer, awakeComputerUse). */
export function awakeCount(
  s: { keepAwake: boolean; awakeServer: boolean; awakeComputerUse: boolean },
  n: { working: number; sessions: number; tools: number },
): number {
  if (!s.keepAwake) return 0;
  return n.working + (s.awakeServer ? n.sessions : 0) + (s.awakeComputerUse ? n.tools : 0);
}

// COMPAT-UNTIL 2027-07-12: servers that send no spawn kind (Mac service, desktop app)
/** A process the server starts as a tool (MCP server), not as a session or command. Older servers do not say it:
 *  then Cua Driver counts as a tool by its name. */
export function isToolSpawn(m: { kind?: unknown; argv?: unknown }): boolean {
  if (m.kind === 'tool') return true;
  if (m.kind !== undefined) return false;
  const a0 = Array.isArray(m.argv) ? m.argv[0] : null;
  return a0 === 'cua-driver';
}
