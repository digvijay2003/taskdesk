// AI providers opens by itself once per limit hit (App.tsx). The chats it opened for are kept in this browser, so a
// reload does not take a limit that still waits for a new one.

/** The chats at a limit that were there before a reload; none when nothing (or nothing readable) is stored. */
export function readLimitSeen(raw: string | null): Set<string> {
  try {
    const ids: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

/** Whether a chat is at a limit now that was not before. */
export const hasNewLimit = (ids: Set<string>, seen: Set<string>): boolean => [...ids].some((id) => !seen.has(id));
