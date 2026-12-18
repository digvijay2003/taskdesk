// Dreamshift's fixed Bots in the phones' task list (web/view.ts `fixedBotListed`): the Personal Assistant's chat
// (`channel: 'whatsapp'`) and the person's Inbox manager are hidden tasks (store.ts isHiddenTask), but like every Bot
// they show in Working while they work and in Needs you when they need the person. The web reads the same rule.
import { managerTaskId } from './inbox.ts';
import type { Task } from './store.ts';
import { fixedBotListed } from '../web/view.ts';

/** inbox.json is read at most every 30 s per person: the list asks for every hidden Inbox task. */
const TTL = 30_000;
const managers = new Map<string, { id: string | undefined; at: number }>();
function managerOf(person: string | null, now: number): string | undefined {
  const key = person ?? '';
  const hit = managers.get(key);
  if (hit && now - hit.at < TTL) return hit.id;
  const id = managerTaskId(person);
  managers.set(key, { id, at: now });
  return id;
}

type FixedTask = Pick<Task, 'id' | 'channel' | 'listed' | 'owner' | 'status' | 'busy' | 'pending' | 'asking' | 'remindAt' | 'workflow'>;

/** The task is a fixed Bot: the assistant's chat, or the Inbox manager of its owner. */
export function isFixedBot(t: FixedTask, now = Date.now()): boolean {
  if (t.channel === 'whatsapp') return true;
  return t.channel === 'inbox' && !t.listed && managerOf(t.owner ?? null, now) === t.id;
}

/** A fixed Bot that has a row in the lists now: it works or needs the person. */
export const fixedBotShown = (t: FixedTask, now = Date.now()) => isFixedBot(t, now) && fixedBotListed(t, now);
