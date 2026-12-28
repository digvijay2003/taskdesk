// "Sign in on <computer>" on the AI-account screen (web/TourModel.tsx, web/TourSignIn.tsx; server/signinoncomputer.ts
// is the design): ChatGPT, Google Gemini and OpenRouter sign in on the server as before, and their page opens in the
// default browser of the person's paired computer. The words for each state, and when the screen opens it there by
// itself. Pure, tested.
import { t } from "./i18n.ts";

export type RemoteProvider = "codex" | "antigravity" | "openrouter";
export type RemoteState = { state: "opening" } | { state: "open"; code: string | null } | { state: "failed"; message: string };

/** The tour opens the page on the computer by itself (the person's click on the sign-in button) only on a server with
 *  the computer online, and not in the desktop app: that app runs on a computer already and opens the person's own
 *  default browser there (main.cjs `openInBrowser`), so the computer's question would be one step too many. */
export const opensOnComputer = (o: { server: boolean; computer: unknown; desktop: boolean }) => o.server && !!o.computer && !o.desktop;

/** The status line for the page on the computer. */
export function remoteLine(provider: RemoteProvider, r: RemoteState, computer: string): string {
  if (r.state === "opening") return t("Opening the sign-in page on {computer}…", { computer });
  if (r.state === "failed") return r.message;
  if (provider === "codex") return r.code ? t("The sign-in page is open on {computer}. Enter this code there:", { computer }) : t("The sign-in page is open on {computer}. Finish signing in there.", { computer });
  if (provider === "antigravity") return t("The sign-in page is open on {computer}. Sign in with Google there, then paste the code here.", { computer });
  return t("The sign-in page is open on {computer}. Allow it there; Dreamshift checks the connection automatically.", { computer });
}

/** The button that opens it there (again). */
export const remoteButton = (computer: string, again: boolean) => (again ? t("Open on {computer} again", { computer }) : t("Open on {computer}", { computer }));
