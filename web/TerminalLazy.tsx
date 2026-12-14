// The terminal pane, loaded when a terminal first opens. xterm.js is about 320 kB of the main script and most people
// never open a terminal in a session, so web/Terminal.tsx (and xterm with it) lives in a chunk of its own.
// Import TerminalPane from here; take the TermSpec type from ./Terminal.tsx with `import type` (types cost nothing).
// A chunk that an update has removed is handled in web/main.tsx (vite:preloadError reloads the page).
import { Suspense, lazy, type ComponentProps } from 'react';
import { SkeletonRows } from './components/ui/skeleton.tsx';
import { Shimmer } from './components/ui/shimmer.tsx';
import { t } from './i18n.ts';

const Pane = lazy(() => import('./Terminal.tsx').then((m) => ({ default: m.TerminalPane })));

export function TerminalPane(props: ComponentProps<typeof Pane>) {
  const fallback = (
    <div className={props.docked ? 'term docked' : 'term'} hidden={props.hidden} role="status" aria-busy="true" aria-label={t('Starting…')}>
      <div className="term-head">
        <span className="term-title">{props.spec.label}</span>
        <Shimmer className="term-starting">{t('Starting…')}</Shimmer>
      </div>
      <SkeletonRows rows={3} label={t('Starting…')} className="set-skel" />
    </div>
  );
  return (
    <Suspense fallback={fallback}>
      <Pane {...props} />
    </Suspense>
  );
}
