// The saved servers of one device (desktop app, browser, phone apps): one list in the order they were added, one current
// entry. The same rules run on iOS (Servers.swift) and Android (Servers.kt) with the cases in web/servers.cases.json.
export type SavedServer = { id: string; name: string; host: string };

const DEFAULT_PORT: Record<string, string> = { "https:": "443", "http:": "80" };

/** A server's key from its address: lowercase, no path, no default port; an address without a scheme is https. */
export function serverKey(address: string): string {
  let s = address.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  const m = /^([a-z][a-z0-9+.-]*:)\/\/([^/?#]*)/i.exec(s);
  if (!m) return s.toLowerCase();
  const scheme = m[1].toLowerCase();
  let host = m[2].toLowerCase();
  const port = /:(\d+)$/.exec(host)?.[1];
  if (port && DEFAULT_PORT[scheme] === port) host = host.slice(0, -(port.length + 1));
  return `${scheme}//${host}`;
}

/** Adds a server at the end, or updates a known one in its place (an empty name keeps the old name). */
export function upsertServer(list: SavedServer[], add: SavedServer): SavedServer[] {
  const i = list.findIndex((s) => s.id === add.id);
  if (i < 0) return [...list, add];
  const next = list.slice();
  next[i] = { ...list[i], ...add, name: add.name || list[i].name };
  return next;
}

/** Removes a server; when it was the current one, the next becomes current (or the one before, or none). */
export function removeServer<T extends { id: string } | string>(list: T[], current: string | null, id: string): { list: T[]; current: string | null } {
  const idOf = (s: T) => (typeof s === "string" ? s : s.id);
  const i = list.findIndex((s) => idOf(s) === id);
  if (i < 0) return { list, current };
  const next = list.filter((_, j) => j !== i);
  if (current !== id) return { list: next, current };
  const pick = next[i] ?? next[i - 1];
  return { list: next, current: pick ? idOf(pick) : null };
}

/** What the switcher shows: the name, the host when there is none, and the host after a name two servers share. */
export function serverLabels(list: SavedServer[]): string[] {
  const count = new Map<string, number>();
  for (const s of list) if (s.name) count.set(s.name, (count.get(s.name) ?? 0) + 1);
  return list.map((s) => (!s.name ? s.host : (count.get(s.name) ?? 0) > 1 ? `${s.name} (${s.host})` : s.name));
}
