// The GitHub star prompt (star.ts has the rules; server/githubstar.ts checks and stars with the person's `gh` login).
// A card like T3 Code's: "Enjoying Dreamshift?", Star on GitHub, Dismiss. Star stars in place through the service; when
// it cannot (no gh login, no permission) it opens the repository on GitHub instead. App renders it at the foot of the
// sidebar, above the account row, so it covers no page (#1196); with the sidebar hidden it waits there unseen.
import { memo, useEffect, useId, useRef, useState } from 'react';
import { api } from './api.ts';
import { I } from './icons.tsx';
import { IDLE_MS, STAR_CHECK, markDismissed } from './star.ts';
import { Button, CloseX } from "./ui.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { Switch } from "./components/ui/switch.tsx";
import { Label } from "./components/ui/label.tsx";
import { useT } from './i18n.ts';

const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'focus'] as const;

/** Resolves after IDLE_MS without input while this window has focus. */
function waitForIdle(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(timer);
      for (const t of ACTIVITY) window.removeEventListener(t, restart, true);
    };
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        // Input in another app never reaches us: the next focus restarts the wait.
        if (!document.hasFocus()) return;
        stop();
        resolve();
      }, IDLE_MS);
    };
    signal.addEventListener('abort', stop);
    for (const t of ACTIVITY) window.addEventListener(t, restart, { capture: true, passive: true });
    restart();
  });
}

/** One burst of confetti from the card; a canvas of its own that goes when done. */
export function celebrate(from: DOMRect | undefined) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const c = document.createElement('canvas');
  c.className = 'star-confetti';
  const dpr = window.devicePixelRatio || 1;
  c.width = innerWidth * dpr;
  c.height = innerHeight * dpr;
  document.body.appendChild(c);
  const g = c.getContext('2d');
  if (!g) return c.remove();
  g.scale(dpr, dpr);
  const x0 = from ? from.left + from.width / 2 : innerWidth * 0.83;
  const y0 = from ? from.top + from.height / 2 : innerHeight * 0.15;
  const colors = ['#f59e0b', '#ef4444', '#3b82f6', '#10b981', '#a855f7', '#ec4899'];
  const parts = Array.from({ length: 160 }, () => {
    const a = Math.random() * Math.PI * 2;
    const v = 4 + Math.random() * 9;
    return { x: x0, y: y0, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 3, r: Math.random() * Math.PI, w: 5 + Math.random() * 5, color: colors[Math.floor(Math.random() * colors.length)] };
  });
  let frame = 0;
  const tick = () => {
    frame++;
    g.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vx *= 0.97;
      p.vy = p.vy * 0.97 + 0.45;
      p.x += p.vx;
      p.y += p.vy;
      p.r += 0.15;
      g.save();
      g.globalAlpha = Math.max(0, 1 - frame / 140);
      g.translate(p.x, p.y);
      g.rotate(p.r);
      g.fillStyle = p.color;
      g.fillRect(-p.w / 2, -p.w / 4, p.w, p.w / 2);
      g.restore();
    }
    if (frame < 140) requestAnimationFrame(tick);
    else c.remove();
  };
  requestAnimationFrame(tick);
}

type State = { phase: 'ask' | 'starring' | 'open' | 'thanks'; repo: string };

export const StarPrompt = memo(function StarPrompt() {
  const tr = useT();
  const [state, setState] = useState<State | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  const starring = useRef(false);
  const busy = useRef(false);

  useEffect(() => {
    const ctl = new AbortController();
    const check = async () => {
      if (shown.current || busy.current) return;
      busy.current = true;
      try {
        // Only when this GitHub login has not starred yet and the person never closed it (on any device).
        const s = await api.githubStar();
        if (s.done) {
          markDismissed(localStorage);
          return;
        }
        await waitForIdle(ctl.signal);
        if (ctl.signal.aborted || shown.current) return;
        shown.current = true;
        setState({ phase: 'ask', repo: s.repo });
      } catch {
        // offline or an older service: ask another time
      } finally {
        busy.current = false;
      }
    };
    window.addEventListener(STAR_CHECK, check);
    return () => {
      ctl.abort();
      window.removeEventListener(STAR_CHECK, check);
    };
  }, []);

  if (!state) return null;
  const url = `https://github.com/${state.repo}`;
  const close = () => {
    if (state.phase === 'starring') return;
    if (state.phase !== 'thanks') {
      markDismissed(localStorage);
      void api.githubStarDismiss().catch(() => {});
    }
    setState(null);
  };
  const openGitHub = () => {
    window.open(url, '_blank', 'noreferrer');
    close();
  };
  const star = async () => {
    if (starring.current) return;
    starring.current = true;
    setState({ ...state, phase: 'starring' });
    const ok = await api.githubStarNow().then((r) => r.ok, () => false);
    starring.current = false;
    if (ok) {
      markDismissed(localStorage);
      setState({ ...state, phase: 'thanks' });
      celebrate(card.current?.getBoundingClientRect());
      setTimeout(() => setState((s) => (s?.phase === 'thanks' ? null : s)), 5000);
      return;
    }
    // Keep the fallback a separate click so a failed request never opens a tab unexpectedly.
    setState({ ...state, phase: 'open' });
  };

  if (state.phase === 'thanks') {
    return (
      <div ref={card} className="star-card thanks" role="status">
        <span className="star-icon">
          <I.star />
        </span>
        <div className="star-text">
          <strong>{tr('Thanks for the star!')}</strong>
          <span>{tr('It really helps Dreamshift grow.')}</span>
        </div>
        <CloseX label={tr('Close')} onClick={close} />
      </div>
    );
  }
  return (
    // A quiet card in the corner, not a modal: a named region (the focus stays where the person works).
    <div ref={card} className="star-card" role="region" aria-label={tr('Star Dreamshift on GitHub')}>
      <span className="star-icon">
        <I.star />
      </span>
      <div className="star-text">
        <strong>{tr('Enjoying Dreamshift?')}</strong>
        <span>{tr('Give us a star on GitHub to let us know!')}</span>
        <div className="star-actions">
          <Button variant="ghost" size="sm" className="star-ghost" disabled={state.phase === 'starring'} onClick={close}>
            {tr('Dismiss')}
          </Button>
          {state.phase === 'open' ? (
            <Button variant="primary" size="sm" className="star-main" onClick={openGitHub}>
              {tr('Open GitHub')}
            </Button>
          ) : (
            <Button busy={state.phase === 'starring'} variant="primary" size="sm" className="star-main" disabled={state.phase === 'starring'} onClick={() => void star()} tip={tr('Stars it with your GitHub sign-in')}>
              {state.phase === 'starring' ? tr('Starring…') : tr('Star on GitHub')}
            </Button>
          )}
        </div>
      </div>
      {state.phase !== 'starring' && <CloseX label={tr('Close')} onClick={close} />}
    </div>
  );
});

/** "Star Dreamshift on GitHub" next to a Sign in to GitHub button: ticked by default, the person can untick it before
 *  the click. Ticked, the sign-in stars the repository once it worked (`api.githubLogin(star)`). `card`: the welcome
 *  tour's GitHub step shows it as a small card with a star and a switch (the same choice, made to look like a part of
 *  the screen); the checklist and Settings keep the small tickbox. */
export function StarTick({ on, onChange, card = false }: { on: boolean; onChange: (on: boolean) => void; card?: boolean }) {
  const tr = useT();
  const id = useId();
  if (card)
    return (
      <label className="star-card-row" htmlFor={id}>
        <span className="star-card-icon" aria-hidden="true">
          <I.star />
        </span>
        <span className="star-card-text">
          <b>{tr('Star Dreamshift on GitHub')}</b>
          <span>{tr('Helps a small open-source team. Your sign-in does it once.')}</span>
        </span>
        <Switch id={id} checked={on} onCheckedChange={(v) => onChange(v === true)} />
      </label>
    );
  return (
    <span className="star-tick" data-tip={tr('Once you are signed in, your GitHub login stars dreamshiftdev/dreamshift. Untick to skip')}>
      <Checkbox id={id} checked={on} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id}>{tr('Star Dreamshift on GitHub')}</Label>
    </span>
  );
}
