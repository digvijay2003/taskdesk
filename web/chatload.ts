// Loading a task's chat (#1322): what a failed load reports, and which chats load again after a reconnect.

/** The line for the client error log (web/errors.ts) when a chat did not load. */
export function chatLoadError(taskId: string, message: string): string {
  return `Chat ${taskId} did not load: ${message}`;
}

/**
 * The chats to load again when the connection is back: the loaded ones (events may have come while offline), the
 * open one and the ones whose load failed (they have no events yet, so they are not among the loaded). Each once.
 */
export function reloadOnReconnect(loaded: string[], open: string | null | undefined, failed: string[]): string[] {
  return [...new Set([...(open ? [open] : []), ...loaded, ...failed])];
}

/**
 * The open task's chat to load (App.tsx: ahead, and again at a connect), only while the task list has the task. The
 * open task is saved for the next start, and it can be gone by then (deleted on another device): its load only
 * answers "No such task", six tries each time and again on later changes of the task list, with a false "did not
 * load" line in the error log and in the bug reports. A task the list does not have shows no chat anyway.
 */
export function openChatToLoad(open: string | null | undefined, inList: (id: string) => boolean): string | null {
  return open && inList(open) ? open : null;
}
