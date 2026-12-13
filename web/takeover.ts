// A Bot takeover offer as a card in the Bot's chat (server handover.ts, proposal kind "takeover"): only the person it
// is offered to sees it and answers it (Take it over / No); the owner and the rest of the team only see the activity
// row. Pure; the cases are in takeover.cases.json (also run by the iPhone's TakeoverTests and Android's TakeoverTest).

export type ProposalLike = { kind: string; to?: string } | null | undefined;

/** Whether a card with this proposal shows to `me` (null: single-user, no person). */
export const proposalShown = (p: ProposalLike, me: string | null): boolean => p?.kind !== 'takeover' || (!!me && p.to === me);

/** The replies of the card's two buttons (server routes/tasks.ts answerProposal). */
export const TAKEOVER_YES = 'takeover-yes';
export const TAKEOVER_NO = 'takeover-no';
