// A task or Bot takeover offer as a card in its chat (server handover.ts, proposal kind "takeover"): only the person it
// is offered to sees it and answers it (Take it over / No); the owner and the rest of the team only see the activity
// row. Pure; the cases are in takeover.cases.json (also run by the iPhone's TakeoverTests and Android's TakeoverTest).

export type ProposalLike = { kind: string; to?: string } | null | undefined;

/** Whether a card with this proposal shows to `me` (null: single-user, no person). */
export const proposalShown = (p: ProposalLike, me: string | null): boolean => p?.kind !== 'takeover' || (!!me && p.to === me);

/** The replies of the card's two buttons (server routes/tasks.ts answerProposal). */
export const TAKEOVER_YES = 'takeover-yes';
export const TAKEOVER_NO = 'takeover-no';

/** Whether "Hand over to…" (⇧L, the task menu, ⌘K) is offered on this task to `me`: a shared Dreamshift, my own task,
 *  not a Bot (Bot settings › Owner hands those over), not incognito or a chat task, and not already accepted. */
export const handoverShown = (
  t: { owner?: string; bot?: unknown; incognito?: boolean; channel?: string | null; ownerOffer?: { taken?: boolean } | null; status?: string },
  me: string | null,
): boolean => !!me && t.owner === me && !t.bot && !t.incognito && !t.channel && !t.ownerOffer?.taken && t.status !== 'archived';

/** The event ⇧L and ⌘K send to the open chat: it opens the person picker (or takes a standing offer back). */
export const HANDOVER_EVENT = 'taskdesk:handover';

/** A task or Bot offered to `me` that they have not answered yet: it waits for their "Take it over". */
export const offeredToMe = (t: { ownerOffer?: { to: string; taken?: boolean } | null; status?: string }, me: string | null): boolean =>
  !!me && t.ownerOffer?.to === me && !t.ownerOffer.taken && t.status !== 'archived';

/** The sidebar's rows with the offers to `me` first (in their order), then the rest; `all` holds every row of every
 *  list, so an offer shows on top whatever list it would be in. Archive shows as it is. */
export function withOffers<T extends { id: string; ownerOffer?: { to: string; taken?: boolean } | null; status?: string }>(rows: T[], all: T[], archive: boolean, me: string | null): T[] {
  if (archive || !me) return rows;
  const offers = all.filter((t) => offeredToMe(t, me));
  if (!offers.length) return rows;
  const ids = new Set(offers.map((t) => t.id));
  return [...offers, ...rows.filter((t) => !ids.has(t.id))];
}

/** Head key of the offers' group in the sidebar (never a folder's name). */
export const OFFER_HEAD = '\u0000offer';
