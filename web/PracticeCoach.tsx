// The welcome tour's coach (web/demo.html?practice=1): a card over the real app in demo mode that names one key at a
// time, and the short "All set!" at the end. It only reads: the demo's tasks (web/demomode.ts), the task open in the
// app (OPEN_TASK_EVENT) and whether a field has the focus. The app itself does every step, so the practice is always
// the interface people get. Rules: web/practice.ts. The tour around it (web/Practice.tsx) hears the end by message.
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Kbd } from './ui/parts.tsx';
import { celebrate } from './StarPrompt.tsx';
import { useT } from './i18n.ts';
import { demoTasks, onDemoChange } from './demomode.ts';
import { OPEN_TASK_EVENT } from './demolink.ts';
import { coachFor, PRACTICE_MESSAGE, STEPS, type PracticeEnd } from './practice.ts';

/** Tells the tour around the page; alone (no tour) the demo just goes on. */
function tell(end: PracticeEnd) {
  if (window.parent !== window) window.parent.postMessage({ type: PRACTICE_MESSAGE, end }, location.origin);
}

const typingNow = () => {
  const a = document.activeElement as HTMLElement | null;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
};

function Coach() {
  const tr = useT();
  const [, bump] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const zeroAt = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const again = () => bump((n) => n + 1);
    const off = onDemoChange(again);
    const onOpen = (e: Event) => setOpen((e as CustomEvent<string | null>).detail);
    const onFocus = () => setTimeout(() => setTyping(typingNow()), 0);
    window.addEventListener(OPEN_TASK_EVENT, onOpen);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onFocus);
    // Working tasks come back by themselves and reminders run out: look again now and then.
    const tick = setInterval(again, 1000);
    return () => {
      off();
      window.removeEventListener(OPEN_TASK_EVENT, onOpen);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onFocus);
      clearInterval(tick);
    };
  }, []);

  const c = coachFor(demoTasks(), open, typing, Date.now());

  useEffect(() => {
    if (c.zero) celebrate(zeroAt.current?.getBoundingClientRect());
  }, [c.zero]);

  // At the end ↵ goes on with the tour; before it, the app has every key.
  useEffect(() => {
    if (!c.zero) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      tell('done');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [c.zero]);

  if (c.zero)
    return (
      <div className="pc-zero" role="status" aria-labelledby="pc-zero-title">
        <div className="pc-zero-card" ref={zeroAt}>
          <h1 id="pc-zero-title">{tr('All set!')}</h1>
          <p>{tr('You just took your first steps in Taskdesk.')}</p>
          <Button variant="primary" size="lg" kbd="↵" onClick={() => tell('done')}>
            {tr('Continue')}
          </Button>
        </div>
      </div>
    );

  return (
    <div className="pr-coach" key={`${c.task}-${c.open}-${c.keys.join('')}`} role="status">
      <div className="pr-coach-head">
        <span>{tr('Demo · {n} of {total}', { n: c.done, total: c.total })}</span>
        <Button variant="ghost" size="sm" onClick={() => tell('skip')} tip={tr('Skip the demo')}>
          {tr('Skip')}
        </Button>
      </div>
      <div className="pr-coach-say">{tr(c.say)}</div>
      <div className="pr-coach-keys">
        {c.type === 'tom' && <span className="pr-or">{tr('type “tom”, then')}</span>}
        {c.type === '…' && <span className="pr-or">{tr('type, then')}</span>}
        {c.keys.map((k) => (
          <Kbd key={k} className="keycap">
            {k}
          </Kbd>
        ))}
      </div>
      <p className="pr-coach-why">{tr(c.why)}</p>
      <div className="pr-dots" aria-hidden>
        {STEPS.map((s, i) => (
          <i key={s.task} className={i < c.done ? 'done' : i === c.done ? 'on' : ''} />
        ))}
      </div>
    </div>
  );
}

/** Puts the coach on the page (web/demo.tsx, practice mode). */
export function mountCoach() {
  const at = document.createElement('div');
  at.className = 'practice-coach';
  document.body.append(at);
  createRoot(at).render(<Coach />);
}
