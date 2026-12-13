// "Use Claude from <computer>" on the AI-account screen (web/TourModel.tsx; server/claudefromcomputer.ts is the design):
// the words for the offer and for each state of the key being made on the computer. Pure, tested.
import type { ClaudeKeyView, ClaudeOffer } from "./api.ts";
import { t } from "./i18n.ts";

/** The choice on the list: its title, the line under it and the main button. */
export function offerChoice(o: ClaudeOffer): { label: string; note: string; go: string } {
  const computer = o.computer.name;
  return {
    label: t("Use Claude from {computer}", { computer }),
    note: o.email
      ? t("You are signed in to Claude Code on {computer} as {email}. Taskdesk makes a key for this server there; you confirm once in the browser on {computer}.", { computer, email: o.email })
      : t("You are signed in to Claude Code on {computer}. Taskdesk makes a key for this server there; you confirm once in the browser on {computer}.", { computer }),
    go: t("Use Claude from {computer}", { computer }),
  };
}

/** The line for the key's state (the server sends which one; the words are the app's, translated). */
export function keyLine(v: ClaudeKeyView): string {
  const p = { computer: v.computer, email: v.email ?? "" };
  switch (v.line) {
    case "waiting":
      return t("Allow it on {computer}, then click Authorize in the browser that opens there.", p);
    case "codeSent":
      return t("Checking the code…");
    case "saving":
      return t("Saving the key on this server…");
    case "done":
      return v.email ? t("Done. Your agents here use Claude as {email}.", p) : t("Done. Your agents here use Claude now.");
    case "noClaude":
      return t("Claude Code is not on {computer} any more. Sign in with Claude here instead.", p);
    case "refused":
      return t("{computer} did not run it. Try again and allow it there, or sign in with Claude here instead.", p);
    case "slow":
      return t("No key after 10 minutes. Try again, or sign in with Claude here instead.");
    case "cancelled":
      return t("Cancelled.");
    case "saveFailed":
      return t("The key came, but this server could not keep it.");
    default:
      return t("No key came back from {computer}. Try again, or sign in with Claude here instead.", p);
  }
}

/** What the screen offers in each state: the code field (a paste link is there, Mac and Linux), Try again, a spinner. */
export function keyStep(v: ClaudeKeyView | null): { busy: boolean; code: boolean; retry: boolean; done: boolean } {
  if (!v) return { busy: true, code: false, retry: false, done: false };
  const live = v.state === "waiting" || v.state === "code-sent" || v.state === "saving";
  return { busy: live, code: v.state === "waiting" && !!v.url, retry: v.state === "failed" || v.state === "cancelled", done: v.state === "done" };
}
