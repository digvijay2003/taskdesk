// What a task says when Claude refused to run it for want of a login (runner.ts `afterTurn`): an expired login, a
// rejected server token, or no Claude login at all. The last is the normal state of a fresh install or a fresh server
// before the tour's model step: it must not read as "the login expired" (nothing ever expired), but point to connecting
// a model. Pure, tested in loginfail.test.ts.

export type LoginFailure = {
  /** The status line in the chat (as it is when `noModel`; else the runner adds "Switch the account or provider (⇧A) to go on."). */
  text: string;
  /** A login that was there and broke: "Login expired", the "Sign in again" banner. */
  login: boolean;
  /** No model connected yet: "No model", the "Connect a model" banner. */
  noModel: boolean;
};

export const NO_MODEL_TEXT =
  'No AI model is connected yet. Connect one in Settings › AI models (⇧A): a Claude account, Codex, OpenRouter or a local model. Then reply to go on.';

/** `server`: this runs on a Taskdesk server; `configured`: the task's person has a usable Claude login (`claudeConfigured`). */
export function loginFailure(server: boolean, configured: boolean): LoginFailure {
  if (!configured) return { text: NO_MODEL_TEXT, login: false, noModel: true };
  if (server) return { text: 'Claude rejected the token of this Claude account (run claude setup-token again).', login: true, noModel: false };
  return { text: 'The Claude login expired and could not renew itself. Sign in again: ⇧A, then S on the account.', login: true, noModel: false };
}
