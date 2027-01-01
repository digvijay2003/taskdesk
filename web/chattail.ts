// The end of a chat for loading it ahead (App.tsx prefetch): a task not open yet needs only its last events and its
// cards, not a long history (the server builds it: store.ts eventsPage). The open task loads a page, older pages on
// scroll-up. Pure; shared
// with the server (routes/tasks.ts, store.ts eventsPage); tested in chattail.test.ts.
import { unfinishedCard } from './stack.ts';

/** How many of the last events a chat loaded ahead keeps. */
export const CHAT_TAIL = 60;

/** How many events the open chat loads at a time (its newest page, then older pages as the person scrolls up): about
 *  350 rows of a Bot's chat, more than the chat draws at first (chatwindow.ts WINDOW). */
export const CHAT_PAGE = 3000;

/** How many events all loaded chats may hold together before the ones looked at longest ago are cut back to their
 *  end (App.tsx trimRef, chatload.ts chatsToTrim): a day with a few Bots open kept 200 MB of chats otherwise. */
export const CHAT_CAP = 20000;

/** A page's `limit` (or the older `tail`) parameter: a whole number from 1 to 5000, else none (the whole chat). */
export function tailParam(v: string | null): number | undefined {
  const n = v ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 5000 ? n : undefined;
}

/** What chatEnd reads of an event: the server's stored events and the clients' loaded ones alike. */
export type EndEvent = {
  kind?: string;
  hidden?: unknown;
  proposal?: unknown;
  answered?: unknown;
  closed?: unknown;
  deciding?: unknown;
  cards?: readonly { state: string; decision?: { sent?: boolean } }[];
};

/**
 * A chat's end: the indexes of the events it keeps, in chat order; `start`, the index of the oldest of its own run (its
 * last `keep` visible events before `end`; hidden ones never count and never stay; -1 without one); `older`, the
 * visible events above that run it does not keep. With `cards` (the chat's end, not an older page) the cards the dock
 * and the list still read stay above the run: the newest question, done card and decision stack when the run has none
 * of that kind, every older stack that still has work (a Bot keeps several rounds open for days) and a suggestion that
 * still waits ("Split this chat?"). The one rule for the server's page (store.ts eventsPage), the web's cut-back chat
 * (chatload.ts trimChat) and the Android chat cache (ChatEnd.kt); cases in chatend.cases.json.
 */
export function chatEnd(list: readonly EndEvent[], keep: number, o: { end?: number; cards?: boolean } = {}): { at: number[]; start: number; older: number } {
  const at: number[] = [];
  let i = (o.end ?? list.length) - 1;
  for (; i >= 0 && at.length < keep; i--) if (!list[i].hidden) at.push(i);
  const start = at.length ? at[at.length - 1] : -1;
  const run = at.length;
  if (o.cards ?? true) {
    const taken = new Set<number>();
    const above = (want: (e: EndEvent) => boolean, all: boolean) => {
      for (let j = i; j >= 0; j--) {
        if (list[j].hidden || !want(list[j])) continue;
        if (!taken.has(j)) {
          taken.add(j);
          at.push(j);
        }
        if (!all) return;
      }
    };
    for (const kind of ['ask', 'done', 'stack']) if (!at.some((k) => list[k].kind === kind)) above((e) => e.kind === kind, false);
    above((e) => e.kind === 'stack' && !e.closed && !!e.cards?.some(unfinishedCard), true);
    above((e) => e.kind === 'ask' && !!e.proposal && !e.answered && !e.closed && !e.deciding, false);
  }
  let older = run - at.length;
  for (let j = i; j >= 0; j--) if (!list[j].hidden) older++;
  return { at: at.sort((a, b) => a - b), start, older };
}
