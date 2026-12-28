// The open setup wizard follows the server's tour (server/onboarding.ts): an agent or another window can do or skip a step
// there, and a restarted app goes on from a step that is done. Pure, used by web/Onboarding.tsx.
import { END, ahead, isScreen, isShown, jump, type Ctx, type Flow, type ScreenId } from './setupflow.ts';

/** A step of the server's tour (server/onboarding.ts), as far as the open wizard follows it. */
export type TourStep = { id: string; state: string; at?: number; value?: unknown };
/** What a screen's step looks like, to see that someone changed it while the screen was open. */
export const stepMark = (steps: TourStep[], screen: string): string => {
  const s = steps.find((x) => x.id === screen);
  return s ? `${s.state}:${s.at ?? ''}` : '';
};

/**
 * Where the server's tour takes the open wizard (null: it stays). `seen`: the step of the screen shown as it was when
 * the screen came up (`stepMark`), null when the server had not answered yet. The wizard moves on from a step that is
 * done or skipped only when it was resumed there (null) or someone else (an agent, another window) did it meanwhile;
 * a screen the person went Back to stays. Only to a screen that applies: a resume goes on along the person's path, an
 * agent's step to the first open step (END when none is left).
 */
export function follow(f: Flow, c: Ctx, steps: TourStep[], seen: string | null): Flow | null {
  const step = (id: string) => steps.find((s) => s.id === id);
  const own = step(f.at);
  if (!own || own.state === 'open' || seen === stepMark(steps, f.at)) return null;
  if (f.at === 'hello' && step('use')?.state === 'open') return null; // P1 answers both
  // P1 answered elsewhere: its 'use' step says whether GitHub applies.
  const use = step('use')?.value as { dev?: boolean } | undefined;
  const g: Flow = { ...f, answers: { ...f.answers, dev: f.answers.dev ?? use?.dev === true } };
  if (seen === null) {
    // Screens without a step (bringing work along) are the person's, so a resume does not pass them.
    const to = ahead(g, c).find((id) => (step(id)?.state ?? 'open') === 'open');
    return to && to !== END ? jump(g, to) : null;
  }
  const to = steps.find((s) => s.state === 'open' && isScreen(s.id) && isShown(s.id, c, g.answers));
  return to ? jump(g, to.id as ScreenId) : { ...g, at: END };
}
