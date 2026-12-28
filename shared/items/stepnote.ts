// The item of three more step-like rows in the chat (one item model, like web/toolitem.ts and web/noteitem.ts): the
// orchestrator's note, a command the person ran from a card, and a compaction of the session. Pure, shared by server
// and web; the server sets the fields when it makes or reads an event, the apps only translate and draw. The phone
// apps run shared/items/stepnote.cases.json.
//
// - orchestrator: `labelKey` by its action, `act: 'orchestrator'` (it joins the step group), icon `orchestrator`.
// - command: `labelKey` "You ran: {command}" / "On the computer: {command}" (+ who approved it), icon `terminal`.
// - compact: `labelKey` "Compacted" / "Auto-compacted", the sizes as `sizeKey` + `sizeVars` (shortCount: 300, 12k, 1.3M).

import { clipDots } from '../text/clip.ts';
import { shortCount } from '../../kit/lib/count.mjs';

export type StepNoteIcon = 'orchestrator' | 'terminal' | 'compact';
export type StepNote = { labelKey: string; labelVars?: Record<string, string>; icon: StepNoteIcon; act?: 'orchestrator'; sizeKey?: string; sizeVars?: Record<string, string> };

type In = {
  kind: string;
  action?: string;
  label?: string;
  command?: string;
  where?: string;
  approvedBy?: string;
  trigger?: string;
  before?: number;
  after?: number;
};

export const ORCH_KEYS: Record<string, string> = { continue: 'Orchestrator: went on', answer: 'Orchestrator answered for you', escalate: 'Orchestrator: needs you' };
export const CMD_KEYS = { you: 'You ran: {command}', mac: 'On the computer: {command}', macBy: 'On the computer ({person}): {command}' } as const;
export const COMPACT_KEYS = { manual: 'Compacted', auto: 'Auto-compacted', one: '{n} tokens', two: '{before} → {after} tokens' } as const;
/** Every key this module gives (each has German on web, iOS and Android). */
export const STEP_NOTE_KEYS = [...new Set(Object.values(ORCH_KEYS)), ...Object.values(CMD_KEYS), ...Object.values(COMPACT_KEYS)];

/** The command's text on the line: its label, else the first line of the command, at most this long. */
export const CMD_MAX = 120;

const num = (x: unknown): number | undefined => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : undefined);

/** The item of an orchestrator note, a command or a compaction; undefined for any other kind. Never throws. */
export function stepNote(ev: In): StepNote | undefined {
  if (ev.kind === 'orchestrator') return { labelKey: ORCH_KEYS[ev.action ?? ''] ?? ORCH_KEYS.escalate, icon: 'orchestrator', act: 'orchestrator' };
  if (ev.kind === 'command') {
    const text = (typeof ev.label === 'string' && ev.label.trim()) || (typeof ev.command === 'string' ? ev.command.trim().split('\n')[0] : '');
    const command = clipDots(text, CMD_MAX);
    if (ev.where !== 'mac') return { labelKey: CMD_KEYS.you, labelVars: { command }, icon: 'terminal' };
    const person = typeof ev.approvedBy === 'string' ? ev.approvedBy.trim() : '';
    return person ? { labelKey: CMD_KEYS.macBy, labelVars: { person, command }, icon: 'terminal' } : { labelKey: CMD_KEYS.mac, labelVars: { command }, icon: 'terminal' };
  }
  if (ev.kind === 'compact') {
    const before = num(ev.before);
    const after = num(ev.after);
    const name = ev.trigger === 'manual' ? COMPACT_KEYS.manual : COMPACT_KEYS.auto;
    if (before === undefined) return { labelKey: name, icon: 'compact' };
    return after === undefined
      ? { labelKey: name, icon: 'compact', sizeKey: COMPACT_KEYS.one, sizeVars: { n: shortCount(before) } }
      : { labelKey: name, icon: 'compact', sizeKey: COMPACT_KEYS.two, sizeVars: { before: shortCount(before), after: shortCount(after) } };
  }
  return undefined;
}

/** The fields stepNote sets (to compare a stored event with the current rules). */
export const STEP_NOTE_FIELDS = ['labelKey', 'labelVars', 'icon', 'act', 'sizeKey', 'sizeVars'] as const;
