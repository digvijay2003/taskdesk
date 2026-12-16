// The welcome tour's practice: the real app in demo mode (web/demo.html?practice=1, the sample tasks of web/demo.json,
// nothing leaves the device) with a coach card on top (web/PracticeCoach.tsx). No copy of the app's screens: the
// practice is the interface people get, so it changes with it. Each step of `practice` in demo.json is one task in
// Needs you and the key that clears it (E archive, 1 answer, H later, ↵ reply); the coach reads the demo's state and
// names the next key, and the practice ends when every practice task has left Needs you. Z (the app's own undo)
// brings a task back, and the coach follows. Pure rules here, tested in practice.test.ts.
import data from './demo.json' with { type: 'json' };

export type Need = 'archive' | 'option' | 'later' | 'reply';
export type Step = { task: string; need: Need };

/** The practice's steps, in order (web/demo.json `practice`). */
export const STEPS: Step[] = data.practice.map((s) => ({ task: s.task, need: s.need as Need }));

/** The part of a demo task the coach reads (web/demo.ts keeps the rest). */
export type TaskLike = { id?: unknown; status?: unknown; busy?: unknown; remindAt?: unknown };

/** A task has left Needs you: archived, working again (an answer or a reply), or waiting in Later. */
export function cleared(t: TaskLike | undefined, now: number): boolean {
  if (!t) return true;
  return t.status === 'archived' || t.busy === true || t.status === 'working' || (typeof t.remindAt === 'number' && t.remindAt > now);
}

export type Coach =
  | { zero: true; done: number; total: number }
  | {
      zero: false;
      /** The step's task, and whether it is the task open in the app. */
      task: string;
      open: boolean;
      /** Steps done so far and how many there are (the dots). */
      done: number;
      total: number;
      /** What the coach says (English keys, translated where they show) and the keys on its keycaps. */
      say: string;
      why: string;
      keys: string[];
      /** Text to type before the keys (the remind field, the reply box), if any. */
      type?: string;
    };

/** What the coach shows: the first practice task still in Needs you, or zero. `open` is the task open in the app,
 *  `typing` whether a field has the focus there (the remind dialog after H, the reply box after ↵). */
export function coachFor(tasks: TaskLike[], open: string | null, typing: boolean, now: number, steps: Step[] = STEPS): Coach {
  const byId = new Map(tasks.map((t) => [String(t.id), t]));
  const done = steps.filter((s) => cleared(byId.get(s.task), now)).length;
  // The open task when it is a step still to do (J may land on any of them), else the first step still to do.
  const step = steps.find((s) => s.task === open && !cleared(byId.get(s.task), now)) ?? steps.find((s) => !cleared(byId.get(s.task), now));
  if (!step) return { zero: true, done, total: steps.length };
  const base = { zero: false as const, task: step.task, open: open === step.task, done, total: steps.length };
  if (open !== step.task) {
    // i18n-ignore (English keys, translated where they show)
    if (typing)
      // i18n-ignore (English keys, translated where they show)
      return { ...base, say: 'Open the next chat.', why: 'esc leaves the reply box, then J or K moves through the list.', keys: ['esc'] };
    // i18n-ignore (English keys, translated where they show)
    return { ...base, say: 'Open the next chat.', why: 'J and K move through the list, like in Gmail or Superhuman. The arrow keys work too.', keys: ['J', 'K'] };
  }
  switch (step.need) {
    case 'archive':
      // i18n-ignore (English keys, translated where they show)
      return { ...base, say: 'This one is done. Archive it.', why: 'E archives. The agent stops; its chat stays in Archived. Z brings it back.', keys: ['E'] };
    case 'option':
      // i18n-ignore (English keys, translated where they show)
      return { ...base, say: 'The agent asks you something. Pick the first answer.', why: 'Number keys pick the options on a card. The agent goes on at once.', keys: ['1'] };
    case 'later':
      if (typing)
        // i18n-ignore (English keys, translated where they show)
        return { ...base, say: 'Bring it back tomorrow morning.', why: 'Pick or type a time, then ↵. The chat waits in Later and comes back by itself.', keys: ['↵'], type: 'tom' };
      // i18n-ignore (English keys, translated where they show)
      return { ...base, say: 'Not now. Put it away for later.', why: 'H sets a reminder: the chat waits in Later until the time you pick, then it is back in Needs you.', keys: ['H'] };
    case 'reply':
      if (typing)
        // i18n-ignore (English keys, translated where they show)
        return { ...base, say: 'Write a short answer, then send it.', why: 'While the reply box is open, letters are text. ↵ sends, esc closes the box.', keys: ['↵'], type: '…' };
      // i18n-ignore (English keys, translated where they show)
      return { ...base, say: 'This one needs a few words from you. Reply.', why: '↵ opens the reply box under the chat.', keys: ['↵'] };
  }
}

/** What the practice page tells the welcome tour around it (web/Practice.tsx): finished or skipped. */
export const PRACTICE_MESSAGE = 'taskdesk-practice';
export type PracticeEnd = 'done' | 'skip';
