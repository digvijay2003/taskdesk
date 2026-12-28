// One-time v0.6.0 rebrand reveal overlay for existing Taskdesk users.
// Shows the familiar Taskdesk mark first, smoothly transitions into Dreamshift's Obsidian Corona v6 mark and
// Source Serif 4 wordmark, and hands off to `onComplete` only after the reveal settles so icons and titles switch live.
// Nothing behind it gets an input while it shows (#5173): it sits over an open chat whose card answers to clicks and
// keys, so it swallows every key and pointer event aimed elsewhere, and after "Continue" it stays a moment longer as a
// fading shield, so the rest of that click (and a quick second click) cannot land on a card option.
import { useEffect, useRef, useState } from 'react';
import { BrandWordmark, DreamshiftMark, TaskdeskMark } from './Logo.tsx';
import { Button } from './ui.tsx';
import { useT } from './i18n.ts';

type Phase = 'intro' | 'eclipse' | 'settled';

/** How long the reveal fades out (still taking every click) before the app shows again. */
export const LEAVE_MS = 260;
/** How long after it is gone stray events of the closing click are still swallowed. */
export const SHIELD_AFTER_MS = 400;

export function BrandReveal({ onComplete }: { onComplete: () => void }) {
  const tr = useT();
  const [phase, setPhase] = useState<Phase>(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'settled' : 'intro',
  );

  useEffect(() => {
    if (phase === 'settled') return;
    const t1 = window.setTimeout(() => setPhase('eclipse'), 1250);
    const t2 = window.setTimeout(() => setPhase('settled'), 2450);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  const leaving = useRef(false);
  const [leave, setLeave] = useState(false);
  const finish = () => {
    if (leaving.current) return;
    leaving.current = true;
    setLeave(true);
    window.setTimeout(onComplete, LEAVE_MS);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;
  const settled = useRef(phase === 'settled');
  settled.current = phase === 'settled';
  const root = useRef<HTMLDivElement>(null);

  // Capture phase on the window runs before every other handler (the dock's number keys, ⌘↵, the app's shortcuts).
  useEffect(() => {
    const inside = (e: Event) => !!root.current && e.target instanceof Node && root.current.contains(e.target);
    const onKey = (e: KeyboardEvent) => {
      if (e.type === 'keydown' && (e.key === 'Enter' || e.key === 'Escape')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (settled.current) finishRef.current();
        return;
      }
      // Tab and Space stay with the reveal's own button; everything else stops here.
      if ((e.key === 'Tab' || e.key === ' ') && inside(e) && !leaving.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const onPointer = (e: Event) => {
      if (inside(e) && !leaving.current) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const keys = ['keydown', 'keyup', 'keypress'];
    const pointers = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend'];
    // Not passive: the window's touch listeners are passive by default and could not stop the tap.
    const opts = { capture: true, passive: false };
    for (const t of keys) window.addEventListener(t, onKey as EventListener, opts);
    for (const t of pointers) window.addEventListener(t, onPointer, opts);
    return () => {
      // The last events of the closing click can still be on their way: keep the shield one more beat.
      window.setTimeout(() => {
        for (const t of keys) window.removeEventListener(t, onKey as EventListener, true);
        for (const t of pointers) window.removeEventListener(t, onPointer, true);
      }, SHIELD_AFTER_MS);
    };
  }, []);

  return (
    <div ref={root} className="brand-reveal" data-phase={phase} data-leaving={leave || undefined} aria-label={tr('Taskdesk is now Dreamshift')}>
      <div className="brand-reveal-drag" aria-hidden="true" />
      <div className="brand-reveal-stage">
        <div className="brand-reveal-halo" aria-hidden="true" />
        <div className="brand-reveal-marks" aria-hidden="true">
          <div className="brand-reveal-pulse" />
          <TaskdeskMark tile className="brand-reveal-mark brand-reveal-mark-old" />
          <DreamshiftMark className="brand-reveal-mark brand-reveal-mark-new" />
        </div>
        <p className="brand-reveal-kicker">{tr('Taskdesk is now')}</p>
        <div className="brand-reveal-titles">
          {/* i18n-ignore: product name */}
          <h1 className="brand-reveal-title brand-reveal-title-old" aria-hidden={phase !== 'intro'}>Taskdesk</h1>
          <h1 className="brand-reveal-title brand-reveal-title-new" aria-hidden={phase === 'intro'}>
            <BrandWordmark brand="dreamshift" />
          </h1>
        </div>
        <p className="brand-reveal-copy">
          {tr('Same chats, agents, and settings — a new name and mark.')}
        </p>
        <div className="brand-reveal-actions">
          <Button variant="primary" kbd="↵" onClick={finish} disabled={phase !== 'settled' || leave} autoFocus={phase === 'settled'}>
            {tr('Continue to Dreamshift')}
          </Button>
        </div>
      </div>
    </div>
  );
}
