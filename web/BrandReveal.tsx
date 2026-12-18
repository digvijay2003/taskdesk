// One-time v0.6.0 rebrand reveal overlay for existing Taskdesk users.
// Shows the familiar Taskdesk mark first, smoothly transitions into Dreamshift's Obsidian Corona v6 mark and
// Source Serif 4 wordmark, and hands off to `onComplete` only after the reveal settles so icons and titles switch live.
import { useEffect, useState } from 'react';
import { BrandWordmark, DreamshiftMark, TaskdeskMark } from './Logo.tsx';
import { Button } from './ui.tsx';
import { useT } from './i18n.ts';

type Phase = 'intro' | 'eclipse' | 'settled';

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

  useEffect(() => {
    if (phase !== 'settled') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        onComplete();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, onComplete]);

  return (
    <div className="brand-reveal" data-phase={phase} aria-label={tr('Taskdesk is now Dreamshift')}>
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
          <Button variant="primary" kbd="↵" onClick={onComplete} disabled={phase !== 'settled'} autoFocus={phase === 'settled'}>
            {tr('Continue to Dreamshift')}
          </Button>
        </div>
      </div>
    </div>
  );
}
