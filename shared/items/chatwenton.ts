import { FORKED_FROM } from './noteitem.ts';

export type ChatLike = { kind: string; hidden?: string; labelKey?: string };

/** Whether a chat already has an answer or a second message, so undoing its creation would lose work.
 *  In a forked chat, only events after its "Forked from …" line (the note item's FORKED_FROM) count: any sent message
 *  there is new work. */
export function chatWentOn(chat: readonly ChatLike[] | undefined): boolean {
  if (!chat?.length) return false;
  const fork = chat.findLastIndex((e) => !e.hidden && e.kind === "status" && e.labelKey === FORKED_FROM);
  const start = fork + 1;
  const maxUsers = fork >= 0 ? 0 : 1;
  let users = 0;
  for (let i = start; i < chat.length; i++) {
    const e = chat[i];
    if (e.hidden) continue;
    if (e.kind === "assistant" || e.kind === "fold" || e.kind === "ask" || e.kind === "done" || e.kind === "stack") return true;
    if (e.kind === "user" && ++users > maxUsers) return true;
  }
  return false;
}
