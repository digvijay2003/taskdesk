// A text that comes back into a reply box (Undo, a send that failed, a send later given back) goes in front of what the
// box holds, unless the box holds it already. One rule for the chat (web/imagerefs.ts takeBackSent, web/App.tsx,
// web/Chat.tsx), the Inbox (web/sendlater.ts givenBackText), the iPhone (`Drafts.holds` in TaskDetailView.swift) and
// Android (`Drafts.holds` in Drafts.kt); every app runs the cases of web/draftmerge.cases.json. Pure.

/** Whether the box's text already holds `text` as a paragraph of its own: how a text comes back into the box (`text`, a
 *  blank line, what was typed since), so it never goes in twice. Never a match inside other text, so a message taken
 *  back or not sent is never dropped. */
export function holdsParagraph(box: string, text: string): boolean {
  const t = text.trim();
  const b = box.trim();
  if (!t) return true;
  return b === t || b.startsWith(`${t}\n\n`) || b.endsWith(`\n\n${t}`) || b.includes(`\n\n${t}\n\n`);
}
