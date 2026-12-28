// The kinds of notifications, as server/push.ts `NOTIFY_KINDS` names them: the same list as the phone apps (iPhone
// `Push.kinds` in ios/Dreamshift/Push.swift, Android `NotifyKinds`). Each browser turns single kinds off for itself
// (Settings › Notifications › What reaches this device); the server keeps them with its Web Push subscription.

export type NotifyKind = { id: string; title: string; detail: string };

/** Titles and details are the English source texts (tr keys, shown through tr() by Settings). */
export const NOTIFY_KINDS: NotifyKind[] = [
  { id: "question", title: "Questions", detail: "A chat asks you something or waits for your reply" }, // i18n-ignore
  { id: "approval", title: "Approvals", detail: "Requests you approve: protected accounts, your computer, logins, cards, SMS codes, passkeys" }, // i18n-ignore
  { id: "done", title: "Done", detail: "A chat finished and shows its result" }, // i18n-ignore
  { id: "problem", title: "Errors and limits", detail: "A chat stopped with an error or hit a usage limit" }, // i18n-ignore
  { id: "reminder", title: "Back from Later", detail: "A chat in Later comes back" }, // i18n-ignore
  { id: "todo", title: "To-do reminders", detail: "A reminder you set on a to-do" }, // i18n-ignore
  { id: "account", title: "Logins and handovers", detail: "A login or connector broke, a Bot is handed over to you" }, // i18n-ignore
];

/** The list the server gets as `off` after one switch: known kinds only, in the server's order. */
export function withKind(off: readonly string[], id: string, on: boolean): string[] {
  return NOTIFY_KINDS.map((k) => k.id).filter((k) => (k === id ? !on : off.includes(k)));
}
