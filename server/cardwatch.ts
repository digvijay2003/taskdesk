// Cards that close by themselves once the step they wait for worked (a sign-in, an OAuth consent, a CLI login).
//
// The person should not have to come back and click "Signed in" or "Done" when Taskdesk can see it worked. Two ways:
// - `command`: the agent's ask_user `watch`, a shell command that exits 0 once the step worked (`gh auth status`,
//   `taskdesk doctor`, a curl with the new key). Taskdesk runs it as the task's person every few seconds while the
//   card is open.
// - `browser`: a server-browser sign-in card (ask_user `browser`). Taskdesk looks at the task's tab: once it was on a
//   sign-in page and then stays on a page that is no sign-in page, the sign-in is through.
// Either way the card is answered and the agent gets a message to check the result and go on; the card's own button
// stays for the cases Taskdesk cannot see.
import type { ChatEvent } from './store.ts';

export type CardWatch = {
  /** A shell command that exits 0 once the step worked. */
  command?: string;
  /** Watch the task's server-browser tab for the end of the sign-in. */
  browser?: boolean;
  /** The person the card was put up for: the command only ever runs as them (a Bot handed over to someone else
   *  never runs it as the new owner). */
  owner?: string | null;
  /** When Taskdesk saw it work. */
  done?: number;
};

type AskEv = Extract<ChatEvent, { kind: 'ask' }>;
export type WatchedAsk = AskEv & { watch: CardWatch };

/** How often a card is checked: every 10 s at first, then less often (a command may start a unit or ask an API). */
export function checkEvery(age: number): number {
  if (age < 10 * 60_000) return WATCH_POLL_MS;
  if (age < 60 * 60_000) return 30_000;
  return 60_000;
}

/** Taskdesk stops watching this long after the card came up (the button still works). */
export const WATCH_MS = 3 * 3_600_000;
export const WATCH_POLL_MS = 10_000;
/** One run of a watch command may take this long. */
export const COMMAND_TIMEOUT_MS = 20_000;
/** A browser sign-in counts once the tab stayed off the sign-in pages this many checks in a row (redirect chains). */
export const BROWSER_HITS = 2;
export const MAX_COMMAND = 2_000;

/** The agent's `watch` argument: an error text for the agent, or the command to store. */
export function parseWatch(raw: unknown): string | { error: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { error: 'watch must be a shell command that exits 0 once the step worked, e.g. `gh auth status`.' };
  const cmd = raw.trim();
  if (cmd.length > MAX_COMMAND) return { error: `watch is too long (at most ${MAX_COMMAND} characters); put a longer check into a script file and run that.` };
  return cmd;
}

/** The open cards Taskdesk still watches. */
export function watchedCards(events: ChatEvent[], now = Date.now()): WatchedAsk[] {
  return events.filter((e): e is WatchedAsk => {
    if (e.kind !== 'ask') return false;
    const w = (e as { watch?: CardWatch }).watch;
    return !!w && (!!w.command || !!w.browser) && !w.done && !e.answered && !e.closed && !e.deciding && !(e as { hidden?: unknown }).hidden && now - e.at < WATCH_MS;
  });
}

// Hosts that only sign people in (identity providers), and words of sign-in paths.
const IDP_HOST = /(^|\.)(accounts\.google\.com|gds\.google\.com|duosecurity\.com|login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|appleid\.apple\.com|idmsa\.apple\.com|auth0\.com|okta\.com|onelogin\.com|clerk\.accounts\.dev|accounts\.dev|workos\.com|stytch\.com)$/i;
const AUTH_HOST = /^(login|logon|signin|sign-in|auth|oauth|sso|id|identity|idp|accounts?|secure)\./i;
const AUTH_PATH = /(^|[/_.-])(log[-_]?in|log[-_]?on|sign[-_]?in|sign[-_]?on|sso|saml|oauth2?|openid|authori[sz]e|auth|authenticate|session|sessions|challenge|verify|verification|2fa|mfa|otp|totp|two-factor|passkey|webauthn|password|consent|accountchooser|identifier|select_account)([/_.-]|$)/i;
// The end of a flow: a callback or a "done" page counts as through, also on an auth host or path.
// Only a whole last path segment ("/auth/callback", "/device/success"), not "/signup/complete-profile".
const DONE_PATH = /\/(callback|success|succeeded|complete|completed|done|finished|authorized|connected|approved)\/?$/i;

/** Whether an address still looks like part of a sign-in (an identity provider, a login or consent page). */
export function signInPage(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol)) return false;
  if (DONE_PATH.test(u.pathname)) return false;
  if (IDP_HOST.test(u.hostname)) return true;
  if (AUTH_HOST.test(u.hostname)) return true;
  return AUTH_PATH.test(u.pathname) || /[?&](redirect_uri|client_id|response_type|continue|return_?to|next)=/i.test(u.search);
}

const bare = (raw: string) => {
  if (!URL.canParse(raw)) return raw;
  const u = new URL(raw);
  return `${u.host}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
};

/** A browser card's progress, kept in memory (a restart starts over: it only costs a few checks). */
export type BrowserState = { armed: boolean; hits: number };

/** One check of a browser card: the tab's address now → the next state and whether the sign-in is through. The watch
 *  is armed once the tab showed a sign-in page (a tab that never was on one proves nothing; the card's own page counts
 *  only when it is one: a settings page that waits for a sign-in shows no redirect to tell it). */
export function browserStep(state: BrowserState, cardUrl: string, tabUrl: string | null): { state: BrowserState; through: boolean } {
  if (!tabUrl || !/^https?:/i.test(tabUrl)) return { state: { ...state, hits: 0 }, through: false };
  const onSignIn = signInPage(tabUrl) || (bare(tabUrl) === bare(cardUrl) && signInPage(cardUrl));
  if (onSignIn) return { state: { armed: true, hits: 0 }, through: false };
  if (!state.armed) return { state, through: false };
  const hits = state.hits + 1;
  return { state: { armed: true, hits }, through: hits >= BROWSER_HITS };
}

/** What the agent reads when a watch command passed. */
export const commandNote = (ask: Pick<AskEv, 'question'>, cmd: string, out: string, who: string) => {
  const line = out.trim().split('\n').filter(Boolean).pop()?.slice(0, 300);
  return `[Taskdesk] The card "${ask.question}" is answered by itself: your watch \`${cmd.length > 200 ? `${cmd.slice(0, 200)}…` : cmd}\` now exits 0${line ? ` (last line: ${line})` : ''}, so ${who} did the step. The card is closed. Check the result and continue.`;
};

/** What the agent reads when the server browser's sign-in went through. */
export const browserNote = (ask: Pick<AskEv, 'question'>, tab: { url: string; title?: string }, who: string) =>
  `[Taskdesk] The card "${ask.question}" is answered by itself: ${who}'s sign-in tab in the server browser left the sign-in pages and now shows ${tab.url}${tab.title ? ` ("${tab.title.slice(0, 120)}")` : ''}. The card is closed. Check in the server browser that the sign-in worked, then continue; if it did not, put the card up again.`;

export type WatchDeps = {
  tasks: () => { id: string; asking?: boolean; status: string; place?: string }[];
  events: (taskId: string) => ChatEvent[];
  /** Runs the command as the task's person in its folder: exit code and output. */
  run: (taskId: string, cmd: string) => Promise<{ code: number | null; out: string }>;
  /** The task's server-browser tab now (the one on the sign-in's host first), or null. */
  tab: (taskId: string, host: string) => Promise<{ url: string; title?: string } | null>;
  /** The task's owner now (a handover changes it). */
  owner: (taskId: string) => string | null;
  /** Marks the card done, answers it with the note (the agent goes on). */
  through: (taskId: string, ask: WatchedAsk, note: string) => void;
  who: (taskId: string) => string;
};

const inFlight = new Set<string>();
const lastCheck = new Map<string, number>();
const browserStates = new Map<string, BrowserState>();

/** Forgets the browser states of cards no longer watched (tests, and a tidy map). */
export function resetWatchState() {
  inFlight.clear();
  lastCheck.clear();
  browserStates.clear();
}

/** One round over every watched card. */
export async function checkWatches(d: WatchDeps, now = Date.now()) {
  const jobs: Promise<void>[] = [];
  const live = new Set<string>();
  for (const t of d.tasks()) {
    if (!t.asking || t.status === 'archived') continue;
    for (const ask of watchedCards(d.events(t.id), now)) {
      live.add(ask.id);
      if (inFlight.has(ask.id)) continue;
      const last = lastCheck.get(ask.id);
      if (last !== undefined && now - last < checkEvery(now - ask.at) - 1_000) continue;
      lastCheck.set(ask.id, now);
      inFlight.add(ask.id);
      jobs.push(
        checkOne(d, t.id, ask)
          .then((note) => {
            if (!note) return;
            // The person or the agent may have answered it while the check ran.
            const cur = d.events(t.id).find((e) => e.id === ask.id);
            if (!cur || cur.kind !== 'ask' || cur.answered || cur.closed) return;
            browserStates.delete(ask.id);
            d.through(t.id, ask, note);
          })
          .catch(() => {})
          .finally(() => inFlight.delete(ask.id)),
      );
    }
  }
  for (const id of browserStates.keys()) if (!live.has(id)) browserStates.delete(id);
  for (const id of lastCheck.keys()) if (!live.has(id)) lastCheck.delete(id);
  await Promise.all(jobs);
}

async function checkOne(d: WatchDeps, taskId: string, ask: WatchedAsk): Promise<string | null> {
  const who = d.who(taskId);
  // Only as the person the card was put up for: after a handover nobody's command runs as the new owner unseen.
  if (ask.watch.command && (ask.watch.owner ?? null) === d.owner(taskId)) {
    const r = await d.run(taskId, ask.watch.command);
    if (r.code === 0) return commandNote(ask, ask.watch.command, r.out, who);
  }
  if (ask.watch.browser && ask.browser && URL.canParse(ask.browser)) {
    const tab = await d.tab(taskId, new URL(ask.browser).hostname);
    const step = browserStep(browserStates.get(ask.id) ?? { armed: false, hits: 0 }, ask.browser, tab?.url ?? null);
    browserStates.set(ask.id, step.state);
    if (step.through && tab) return browserNote(ask, tab, who);
  }
  return null;
}
