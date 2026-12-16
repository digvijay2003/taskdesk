// The live accesses of Settings (server/liveaccess.ts): which list shows on which page, the line under each row, and
// which row ⌫ ends. Pure, tested in liveaccess.test.ts. The view is LiveAccess.tsx.
import type { LiveAccess } from "./api.ts";

export type LiveKind = LiveAccess["kind"];

export const ofKind = (list: LiveAccess[], kind: LiveKind) => list.filter((a) => a.kind === kind);

/** The row ⌫ ends: the one under the pointer, else the first (like L for a connector's level). */
export function endTarget(list: LiveAccess[], hovered: string | null): LiveAccess | null {
  return list.find((a) => a.id === hovered) ?? list[0] ?? null;
}

type Tr = (s: string, v?: Record<string, string>) => string;

/** What a computer grant may do there, in words (the scopes of server/macguardsig.ts). */
const SCOPE: Record<string, string> = {
  // i18n-ignore: translated at render
  shell: "commands and files",
  // i18n-ignore: translated at render
  session: "chat sessions",
  // i18n-ignore: translated at render
  tools: "tools",
};

/** The row's name: what it opens. */
export function liveName(a: LiveAccess, tr: Tr): string {
  switch (a.what) {
    case "logins":
      return tr("Logins for {sites}", { sites: a.name });
    case "card":
      return a.amount ? tr("Card for {sites} ({amount})", { sites: a.name, amount: a.amount }) : tr("Card for {sites}", { sites: a.name });
    case "key":
      return tr("Key for {sites}", { sites: a.name });
    case "change":
      return a.name || tr("A change in 1Password");
    case "read":
    case "write":
      return `${a.name || tr("A connector that asks you")} (${tr(a.what === "write" ? "read and write" : "read only")})`;
    case "computer":
      return tr("Your computer: {what}", { what: (a.scopes ?? []).map((s) => tr(SCOPE[s] ?? s)).join(", ") });
  }
}

/** The line under a row: its task, how long it lasts and where it was approved. `time` formats a clock time. */
export function liveLine(a: LiveAccess, tr: Tr, time: (ms: number) => string): string {
  const parts = [a.taskId ? a.taskTitle : tr("All chats")];
  parts.push(a.once ? tr("for one step") : a.until ? tr("until {time}", { time: time(a.until) }) : tr("until it is used"));
  if (a.by) parts.push(tr(a.by === "phone" ? "approved on the phone" : "approved on the computer"));
  return parts.join(" · ");
}
