// The setup wizard's one shell (web/setupflow.ts has the screens): the phase bar on top (named phases, the current one
// marked, done ones ticked), a small "Finish later" top right, and on every screen the same parts: a short mascot
// comment, the title, one sentence, the content, the same footer (Back left, none on the first screen; Skip only on an
// optional screen; exactly one primary button right) and, where the screen has one, a slim line under it to hand the
// setup to an AI agent. Only ↵ and ← show as key badges; every other key stays in its tooltip and the ? help.
// The phases sit on the window's true center at every width (a grid with two equal side columns). When they would touch
// the brand or Finish later, the bar steps down one level at a time (`data-fit`, measured, so long translations and the
// Mac app's window buttons count): full labels, then without the wordmark, then only the current phase named, then one
// short text ("Step 2 of 5 · You"), and last the phases on a row of their own. Works from 400 px wide.
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { StepNumber, Button } from './ui.tsx';
import { Mascot } from './Mascot.tsx';
import { BrandWordmark, TourLogo } from './Logo.tsx';
import { useT } from './i18n.ts';
import { isTyping, ownEnter } from './typing.ts';
import type { PhaseId } from './setupflow.ts';
import { FITS, crowded } from './setupbar.ts';

export type Phase = { id: PhaseId; label: string; state: 'done' | 'now' | 'todo' };

/** The widest level whose phases fit, trying each in turn on the bar itself (no re-render, so no flicker). */
function fitBar(top: HTMLElement) {
  const box = (sel: string) => {
    const el = top.querySelector<HTMLElement>(sel);
    if (!el || !el.getClientRects().length) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right };
  };
  const s = getComputedStyle(top);
  const r = top.getBoundingClientRect();
  const bar = { left: r.left + parseFloat(s.paddingLeft), right: r.right - parseFloat(s.paddingRight) };
  for (const f of FITS) {
    top.dataset.fit = f;
    if (f === 'stack' || !crowded(bar, box(f === 'short' ? '.wz-phase-short' : '.wz-phases'), box('.tour-brand'), box('.wz-top-right'))) return;
  }
}

/** The footer of a screen. `primary` missing: the content has the screen's one main action (a sign-in button). */
export type Foot = {
  back?: () => void;
  skip?: { label?: string; onClick: () => void; tip?: string };
  primary?: { label: string; onClick: () => void; disabled?: boolean; busy?: boolean; tip?: string };
};

export function SetupFrame({ phases, later, children }: { phases: Phase[]; later?: { onClick: () => void; tip?: string }; children: ReactNode }) {
  const tr = useT();
  const now = phases.findIndex((p) => p.state === 'now');
  const top = useRef<HTMLDivElement>(null);
  const shape = phases.map((p) => `${tr(p.label)}:${p.state}`).join(' ') + (later ? ' later' : '');
  useLayoutEffect(() => {
    const el = top.current;
    if (!el) return;
    let width = -1;
    const refit = (force = false) => {
      if (!force && el.clientWidth === width) return; // only a new width: a level's own height change must not loop
      width = el.clientWidth;
      fitBar(el);
    };
    refit(true);
    const ro = new ResizeObserver(() => refit());
    ro.observe(el);
    let live = true;
    void document.fonts?.ready.then(() => live && refit(true));
    return () => {
      live = false;
      ro.disconnect();
    };
  }, [shape]);
  return (
    <div className="tour wz">
      <div className="drag-strip" />
      <div className="tour-top wz-top" ref={top}>
        <span className="tour-brand">
          <TourLogo /> <BrandWordmark brand="dreamshift" className="wz-brand-name" />
        </span>
        {phases.length > 0 && (
          <ol className="wz-phases" aria-label={tr('Setup steps')}>
            {phases.map((p, i) => (
              <li key={p.id} className={`wz-phase is-${p.state}`} aria-current={p.state === 'now' ? 'step' : undefined}>
                <StepNumber n={i + 1} current={p.state === 'now'} done={p.state === 'done'} aria-hidden />
                <span className="wz-phase-label">{tr(p.label)}</span>
                {p.state === 'done' && <span className="sr-only">{tr('done')}</span>}
              </li>
            ))}
          </ol>
        )}
        {now >= 0 && (
          <span className="wz-phase-short" aria-hidden>
            {tr('Step {n} of {total}', { n: now + 1, total: phases.length })} · {tr(phases[now].label)}
          </span>
        )}
        {later && (
          <div className="wz-top-right">
            <Button variant="ghost" size="sm" className="tour-skip wz-later" onClick={later.onClick} tip={later.tip ?? tr('Finish the setup later (esc)')}>
              {tr('Finish later')}
            </Button>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

/** One screen: the mascot's short comment, the title, one sentence, the content, the footer, and under it `agent`: the
 *  slim "Prefer to use your AI agent?" line, in the same place on every screen that has one. */
export function WizardScreen({ id, mascot, title, lede, wide, agent, foot, children }: { id: string; mascot?: string; title: string; lede?: ReactNode; wide?: boolean; agent?: ReactNode; foot: Foot; children?: ReactNode }) {
  return (
    <div className="tour-body" key={id}>
      <section className={`tour-card wz-card ${wide ? 'tw-wide' : ''}`} data-screen={id}>
        {mascot && <Mascot say={mascot} />}
        <h1>{title}</h1>
        {lede && <p className="tour-lede">{lede}</p>}
        {children}
        <FootBar {...foot} />
        {agent && <div className="wz-agent-line">{agent}</div>}
      </section>
    </div>
  );
}

export function FootBar({ back, skip, primary }: Foot) {
  const tr = useT();
  return (
    <div className="tour-foot wz-foot">
      {back ? (
        <Button variant="ghost" kbd="←" onClick={back} tip={tr('Back (←)')}>
          {tr('Back')}
        </Button>
      ) : (
        <span />
      )}
      <span className="tour-foot-right">
        {skip && (
          <Button variant="ghost" onClick={skip.onClick} tip={skip.tip ?? tr('Skip this step (S)')}>
            {skip.label ?? tr('Skip')}
          </Button>
        )}
        {primary && (
          <Button variant="primary" kbd="↵" onClick={primary.onClick} disabled={primary.disabled} busy={primary.busy} tip={primary.tip}>
            {primary.label}
          </Button>
        )}
      </span>
    </div>
  );
}

/** The footer's keys: ↵ the primary button, ← or Backspace Back, S Skip. True when the key was the footer's. */
export function footKey(e: KeyboardEvent, foot: Foot): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  const act = (fn: () => void) => {
    e.preventDefault();
    fn();
    return true;
  };
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.target instanceof HTMLTextAreaElement || ownEnter(e)) return false;
    if (foot.primary && !foot.primary.disabled && !foot.primary.busy) return act(foot.primary.onClick);
    e.preventDefault();
    return true;
  }
  if (isTyping(e)) return false;
  if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && foot.back) return act(foot.back);
  if (e.key.toLowerCase() === 's' && foot.skip) return act(foot.skip.onClick);
  return false;
}
