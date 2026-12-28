// Eclipse Rising: the real Dreamshift icon wakes up (the planet rises into it, the light and the rim open) and then
// squircle waves leave it, one after the other (web/css/eclipse.css). Shown where the app connects to a server. It is a
// picture, never the only sign of waiting: the shimmering line of text under it stays (docs/ui.md "Loading and motion").
import { DreamshiftMark } from './Logo.tsx';
import { useT } from './i18n.ts';

/** `connecting` plays the whole thing; `idle` is the finished icon, no waves (cannot connect). */
export function EclipseMark({ size = 72, state = 'connecting' }: { size?: number; state?: 'connecting' | 'idle' }) {
  const tr = useT();
  return (
    <div
      className="eclipse"
      data-state={state}
      style={{ ['--ec-size' as string]: `${size}px` }}
      role="img"
      aria-label={tr('Loading…')}
    >
      <div className="eclipse-glow" />
      <DreamshiftMark className="eclipse-icon" animate />
      <div className="eclipse-wave" />
      <div className="eclipse-wave" />
      <div className="eclipse-wave" />
      <div className="eclipse-wave" />
    </div>
  );
}
