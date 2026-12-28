// The Inbox's calendar pane (docs/inbox.md "Calendar"): one day's agenda from every Google account the person reads as
// an Inbox channel, read in code as the person (agendaInCode in inboxsync.ts, `readAgenda` in the kit), merged and
// labelled by account (web/inboxcalendar.ts). Read only. Each account's day is kept 5 minutes, so the pane, J/K and
// day steps do not ask Google again; `fresh` reads again.
import { agendaInCode } from './inboxsync.ts';
import { readInbox } from './inbox.ts';
import { dayRange, mergeAgenda, toEvent, type Agenda, type CalAccount, type CalEvent } from '../web/inboxcalendar.ts';
import type { InboxSource } from '../web/inbox-rules.ts';

export const AGENDA_TTL = 5 * 60_000;

type Reader = typeof agendaInCode;
let reader: Reader = agendaInCode;
/** Tests: a fake Calendar in place of the kit. */
export function setAgendaReader(r: Reader | null) {
  reader = r ?? agendaInCode;
  cache.clear();
}

// `gen`: the newest read that started for this key. A read that started earlier never writes its (older) answer over
// a newer one, whichever finishes last (the pane's Refresh while the first read is still on its way).
const cache = new Map<string, { at: number; v?: Awaited<ReturnType<Reader>>; gen: number }>();

/** The Google accounts of the person's Inbox: Gmail channels with a connector, one per connector. */
export function calendarSources(sources: InboxSource[]): InboxSource[] {
  const seen = new Set<string>();
  return sources.filter((s) => s.channel === 'email' && !!s.connector && !seen.has(s.connector) && (seen.add(s.connector), true));
}

export async function agendaFor(person: string | null, day: string, tz: string, { fresh = false, now = Date.now() } = {}): Promise<Agenda> {
  const range = dayRange(day, tz);
  const sources = calendarSources(readInbox(person).sources);
  const accounts: CalAccount[] = [];
  const lists: CalEvent[][] = [];
  await Promise.all(
    sources.map(async (s, i) => {
      const key = `${person ?? ''}|${s.connector}|${range[0]}|${range[1]}`;
      const hit = cache.get(key);
      let v = !fresh && hit?.v && now - hit.at < AGENDA_TTL ? hit.v : null;
      if (!v) {
        const gen = (hit?.gen ?? 0) + 1;
        cache.set(key, { at: hit?.at ?? 0, ...(hit?.v ? { v: hit.v } : {}), gen });
        v = await reader(person, s, range[0], range[1]);
        if (v.ok && cache.get(key)?.gen === gen) {
          cache.set(key, { at: now, v, gen });
          while (cache.size > 200) cache.delete(cache.keys().next().value as string);
        }
      }
      const name = s.label || s.account;
      accounts[i] = { source: s.id, account: name, ok: v.ok, ...(v.ok ? {} : { error: v.error ?? (v.unsupported ? 'This account has no calendar in code.' : 'Could not read the calendar') }) };
      lists[i] = (v.events ?? []).map((r) => toEvent(r, s.id, name, tz)).filter((e): e is CalEvent => !!e);
    }),
  );
  return { day, tz, accounts, events: mergeAgenda(lists, range) };
}
