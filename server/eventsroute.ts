// A task's chat events, for the web (routes/tasks.ts) and the phone listener (mobile.ts) alike: one handler, so a page,
// the version (ETag), the fold and what changed since a version (`since`) follow the same rules for every app. Each
// caller passes its own shape (what a client gets of each event: the web every field with its item, the phones less,
// mobile.ts slimEvents) and its own ETag prefix.
import type http from 'node:http';
import { tailParam } from '../web/chattail.ts';
import { foldEventsForWire, itemOptsOf, type WithItemsOptions } from '../shared/items/chatitem.ts';
import type { ChatItem } from '../shared/contracts/chatitem.gen.ts';
import { foldedPage, foldSteps } from './foldedchat.ts';
import { eventsPage, eventsSince, eventsVersion, getEvents, type ChatEvent, type Task } from './store.ts';
import { jsonGz, jsonVersioned } from './routes/router.ts';

/** What a client gets of a list of events (with `opts` of the task: live, archived, …). */
export type EventShape = (list: ChatEvent[], opts: WithItemsOptions) => ({ id: string; item?: ChatItem } & object)[];

/**
 * Answers `GET /api/tasks/:id/events` for a task the caller may read.
 *
 * - `?since=<version>`: only what changed after that version (eventsSince: new and changed visible events in chat
 *   order, `removed` ids of events hidden since), `{events, removed, version}`; `{reset, version}` when the version is
 *   of another process. With `limit` too (the phones send their page's query along, so an older server that does not
 *   know `since` answers the page as before), the page is answered instead of a reset or of a delta of more than
 *   `limit` events: such a client takes a page as "start again from this page".
 * - `?limit=N` (`tail` is its older name) with `before=<event id>`: a page, the chat's end without `before`; `folded=1`
 *   folds finished turns (foldedchat.ts). `?fold=<id>`: the steps of one fold.
 * - `?v=1`: the whole chat with its version. None: the whole chat as a plain list (older apps).
 *
 * The ETag is the chat's version: an unchanged chat answers 304 before anything is built.
 */
export function answerEvents(req: http.IncomingMessage, res: http.ServerResponse, task: Task, q: URLSearchParams, o: { shape: EventShape; tag: string; out?: <E extends object>(list: E[]) => E[] }): Promise<true> {
  const { shape } = o;
  // `out`: what the caller does to the events it sends, after the fold (the phones' item-only shape, phoneitems.ts).
  const out = o.out ?? (<E extends object>(list: E[]) => list);
  const opts = itemOptsOf(task);
  const fold = q.get('fold');
  const folded = q.get('folded') === '1';
  const limit = tailParam(q.get('limit') ?? q.get('tail'));
  const since = q.get('since');
  if (since) {
    const r = eventsSince(task.id, since);
    if ('events' in r && !(limit && r.events.length > limit)) return jsonGz(req, res, 200, { ...r, events: out(shape(r.events, opts)) });
    if (!limit) return jsonGz(req, res, 200, r);
  }
  const before = limit ? q.get('before')?.replace(/^fold-/, '') || undefined : undefined; // a fold's id (foldEventsForWire) is its first event's
  const stateTag = `${task.busy ? 1 : 0}.${task.status}`;
  // A page in place of a delta (`since` with `limit`) carries the version it was asked from in its ETag, so its 304 is
  // never one of the page asked without it, and the reverse.
  const tag = `${o.tag}.${eventsVersion(task.id)}.${task.owner ?? ''}.${stateTag}.${limit ?? ''}.${before ?? ''}.${q.get('v') ?? ''}.${folded ? 'f' : ''}.${fold ?? ''}${since ? `.s${since}` : ''}`;
  if (fold) return jsonVersioned(req, res, tag, () => out(foldSteps(task, fold, shape)));
  if (limit) return jsonVersioned(req, res, tag, () => {
    if (folded) {
      const page = foldedPage(task, { limit, before }, shape);
      return { ...page, events: out(page.events as object[]) };
    }
    const page = eventsPage(task.id, { limit, before });
    return { ...page, events: out(shape(page.events, opts)) };
  });
  if (q.get('v')) return jsonVersioned(req, res, tag, () => {
    const items = shape(getEvents(task.id), opts);
    return { events: out(folded ? foldEventsForWire(items, opts) : items), older: 0, version: eventsVersion(task.id) };
  });
  return jsonVersioned(req, res, tag, () => {
    const items = shape(getEvents(task.id), opts);
    return out(folded ? foldEventsForWire(items, opts) : items);
  });
}
