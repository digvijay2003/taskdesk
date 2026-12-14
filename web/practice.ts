// The practice of the welcome tour: a safe demo inbox in the app's own layout, cleared to zero with the keys.
// Every demo task needs one thing: E archives a done task, 1 answers a question, H puts a task away for later,
// ↵ opens the reply box for a question that needs a few words. Each step waits for its key; Z undoes the last
// step at any time. The practice ends when nothing needs you. Pure rules here (tested in practice.test.ts); the
// screen is web/Practice.tsx.
import { t } from './i18n.ts';

export type Need = 'archive' | 'option' | 'later' | 'reply';
export type Where = 'input' | 'working' | 'later' | 'archived';

export type DemoTask = {
  id: string;
  title: string;
  folder: string;
  need: Need;
  /** What the person asked the agent. */
  ask: string;
  /** The agent's card: a summary, a question. */
  text: string;
  options?: string[];
  where: Where;
  /** The answer once picked or written. */
  answer?: string;
};

export const DEMO: DemoTask[] = [
  {
    id: 'report',
    // i18n-ignore (English keys, translated where they show)
    title: 'Weekly bug report from Linear',
    folder: 'ops',
    need: 'archive',
    ask: 'Write the weekly bug report.',
    // i18n-ignore (English keys, translated where they show)
    text: 'Done. 14 new bugs this week, 3 urgent. The report is in docs/reports/week-46.md, and I posted the summary to the issue.',
    where: 'input',
  },
  {
    id: 'signup',
    // i18n-ignore (English keys, translated where they show)
    title: 'Fix the signup button on phones',
    folder: 'webshop',
    need: 'option',
    ask: 'The signup button breaks on small phones, fix it.',
    // i18n-ignore (English keys, translated where they show)
    text: 'The button is cut off below 380 px. Should it take the full width on phones?',
    options: ['Yes, full width (Recommended)', 'No, keep it small and wrap the text'],
    where: 'input',
  },
  {
    id: 'offsite',
    // i18n-ignore (English keys, translated where they show)
    title: 'Plan the team offsite',
    folder: 'team',
    need: 'later',
    ask: 'Find venues for our team offsite in May.',
    // i18n-ignore (English keys, translated where they show)
    text: 'I found three venues near Lisbon for 12 people. Pick one now, or when you know the dates?',
    options: ['Casa do Mar, $3,400', 'Quinta Verde, $2,900', 'Hotel Baixa, $4,100'],
    where: 'input',
  },
  {
    id: 'pricing',
    // i18n-ignore (English keys, translated where they show)
    title: 'Update the pricing page copy',
    folder: 'website',
    need: 'reply',
    ask: 'Rewrite the pricing page.',
    // i18n-ignore (English keys, translated where they show)
    text: 'I rewrote the three plan cards. What price should the Pro plan show per month?',
    where: 'input',
  },
];

/** What the screen shows on top of the list: nothing, the remind dialog (after H), or the reply box (after ↵). */
export type Mode = 'list' | 'remind' | 'reply';

export type Practice = {
  tasks: DemoTask[];
  mode: Mode;
  /** The text in the remind field or the reply box. */
  text: string;
  /** The steps done, newest last: Z puts the last one back. */
  done: { id: string; from: Where; answer?: string }[];
  /** Wrong keys in a row on the current step (the coach shakes and says it plainer). */
  miss: number;
  /** A short line for the toast: "Archived", "Back in Needs you", … */
  said: string | null;
};

export const start = (tasks: DemoTask[] = DEMO): Practice => ({ tasks: tasks.map((t) => ({ ...t })), mode: 'list', text: '', done: [], miss: 0, said: null });

/** The task that needs you now: the first one still in Needs you. */
export const current = (p: Practice) => p.tasks.find((t) => t.where === 'input') ?? null;
export const left = (p: Practice) => p.tasks.filter((t) => t.where === 'input').length;
export const atZero = (p: Practice) => left(p) === 0;

/** The keys the current step wants, as shown on the keycaps. */
export function keysFor(p: Practice): string[] {
  const t = current(p);
  if (!t) return [];
  if (p.mode === 'remind') return ['↵'];
  if (p.mode === 'reply') return ['↵'];
  return { archive: ['E'], option: ['1'], later: ['H'], reply: ['↵'] }[t.need];
}

/** What the coach says for the current step. */
export function sayFor(p: Practice): { say: string; why: string } {
  const t = current(p);
  if (!t) return { say: 'Nothing needs you.', why: '' };
  // i18n-ignore (English keys, translated where they show)
  if (p.mode === 'remind') return { say: 'Bring it back tomorrow morning.', why: 'Type a time like “tom”, “eve” or “week”, then ↵. The task waits in Later and comes back by itself.' };
  // i18n-ignore (English keys, translated where they show)
  if (p.mode === 'reply') return { say: 'Write the price, then send it.', why: 'While the reply box is open, letters are text. ↵ sends, esc closes the box.' };
  switch (t.need) {
    case 'archive':
      // i18n-ignore (English keys, translated where they show)
      return { say: 'This one is done. Archive it.', why: 'E archives. The agent stops; its chat stays in the Archive. Z brings it back.' };
    case 'option':
      // i18n-ignore (English keys, translated where they show)
      return { say: 'The agent asks you something. Pick the first answer.', why: 'Number keys pick the options on a card. The agent goes on at once.' };
    case 'later':
      // i18n-ignore (English keys, translated where they show)
      return { say: 'Not now. Put it away for later.', why: 'H hides a task until a time you pick; then it is back in Needs you.' };
    case 'reply':
      // i18n-ignore (English keys, translated where they show)
      return { say: 'This one needs a few words. Open the reply box.', why: '↵ opens the reply box of the open task.' };
  }
}

/** The times the remind dialog offers; typing filters them by word starts, in English or in the words shown in the
 *  app's language ("morgen" finds "Morgen früh"), as the Remind dialog does (`RemindDialog` in dialogs.tsx). */
export const REMIND = ['Tomorrow morning', 'This evening', 'Monday morning', 'In one week'];
export function remindRows(text: string): string[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return REMIND.filter((r) => words.every((w) => `${r} ${t(r)}`.toLowerCase().split(' ').some((x) => x.startsWith(w))));
}

type Key = { key: string; meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean };
const plainKey = (k: Key) => !k.meta && !k.ctrl && !k.alt;

const move = (p: Practice, id: string, to: Where, answer?: string): Practice => {
  const t = p.tasks.find((x) => x.id === id)!;
  const tasks = p.tasks.filter((x) => x.id !== id);
  const moved = { ...t, where: to, answer: answer ?? t.answer };
  // Back in Needs you: on top again, so it is the current step.
  return { ...p, tasks: to === 'input' ? [moved, ...tasks] : [...tasks, moved] };
};

const miss = (p: Practice): Practice => ({ ...p, miss: p.miss + 1, said: null });
const stepDone = (p: Practice, t: DemoTask, to: Where, said: string, answer?: string): Practice => ({
  ...move(p, t.id, to, answer),
  mode: 'list',
  text: '',
  done: [...p.done, { id: t.id, from: t.where, answer: t.answer }],
  miss: 0,
  said,
});

/** Z: the last step back (the task returns to Needs you, on top). */
export function undo(p: Practice): Practice {
  const last = p.done.at(-1);
  if (!last) return { ...p, said: 'Nothing to undo.' };
  const back = move(p, last.id, last.from, undefined);
  return {
    ...back,
    tasks: back.tasks.map((t) => (t.id === last.id ? { ...t, answer: last.answer } : t)),
    mode: 'list',
    text: '',
    done: p.done.slice(0, -1),
    miss: 0,
    said: 'Back in Needs you.',
  };
}

/** Typing in the remind field or the reply box (the screen passes the field's new value). */
export const typed = (p: Practice, text: string): Practice => ({ ...p, text });

/** One key press in the list (not while typing): the next state. Keys the screen handles itself (S, esc to leave
 *  the tour) never reach this. */
export function press(p: Practice, k: Key): Practice {
  const t = current(p);
  // At zero only Z does something: the last step comes back.
  if (!t) return plainKey(k) && k.key.toLowerCase() === 'z' ? undo(p) : p;
  const key = k.key.length === 1 ? k.key.toLowerCase() : k.key;

  if (p.mode === 'remind') {
    if (k.key === 'Escape') return { ...p, mode: 'list', text: '' };
    if (k.key !== 'Enter') return p;
    const row = remindRows(p.text)[0];
    if (!row) return miss(p);
    return stepDone(p, t, 'later', `Later: ${row.toLowerCase()}.`);
  }
  if (p.mode === 'reply') {
    if (k.key === 'Escape') return { ...p, mode: 'list', text: '' };
    if (k.key !== 'Enter' || k.shift) return p;
    const text = p.text.trim();
    if (!text) return miss(p);
    return stepDone(p, t, 'working', 'Sent. The agent goes on.', text);
  }

  if (plainKey(k) && key === 'z') return undo(p);
  if (!plainKey(k)) return miss(p);
  if (t.need === 'archive' && key === 'e') return stepDone(p, t, 'archived', 'Archived.');
  if (t.need === 'option' && key === '1') return stepDone(p, t, 'working', 'Answered. The agent goes on.', t.options?.[0]);
  if (t.need === 'later' && key === 'h') return { ...p, mode: 'remind', text: '', miss: 0, said: null };
  if (t.need === 'reply' && k.key === 'Enter' && !k.shift) return { ...p, mode: 'reply', text: '', miss: 0, said: null };
  return miss(p);
}

/** The keys the practice taught, for the zero screen. */
export const TAUGHT: { keys: string; what: string }[] = [
  { keys: 'E', what: 'archive' },
  { keys: '1–9', what: 'answer' },
  { keys: 'H', what: 'later' },
  { keys: '↵', what: 'reply' },
  { keys: 'Z', what: 'undo' },
];
