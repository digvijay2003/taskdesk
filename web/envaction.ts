// ⌘K's Settings › Environments commands (App.tsx): Settings opens the page, then the page (web/Environments.tsx, a
// lazy page) does it, also when it was not open yet: it takes the pending action when it mounts.
export type EnvAction = "phone" | "computer" | "server" | "ssh" | "expand";
export const ENV_EVENT = "taskdesk-environments";
let pending: EnvAction | null = null;

export function environmentsAction(a: EnvAction) {
  pending = a;
  setTimeout(() => window.dispatchEvent(new Event(ENV_EVENT)), 0);
}

/** The page takes the action that waits (once). */
export function takeEnvironmentsAction(): EnvAction | null {
  const a = pending;
  pending = null;
  return a;
}
