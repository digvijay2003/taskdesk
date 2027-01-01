// Startup migrations of the data in DATA_DIR. Today one: turning a single-user Dreamshift into a multiplayer one
// (people.json exists). It backs up tasks.json and the events once, gives every task without an owner to the
// first admin and copies settings.json to that admin's people/<id>/settings.json. Without people.json nothing
// happens. Safe to run on every start: each step only does what is still missing.
import fs from 'node:fs';
import { writeFileAtomic } from '../kit/lib/writeatomic.cjs';
import path from 'node:path';
import { isMultiplayer, listPeople } from './people.ts';
import { DATA_DIR, migrateTasks, type Task, type Undo } from './store.ts';
import { setAside } from './setaside.ts';
import { UI_DICTS } from '../web/i18n/server.ts';

const STATE_FILE = () => path.join(DATA_DIR, 'migrations.json');
type State = { multiplayer?: { backup: string; at: number } };

function readState(): State {
  try {
    const v = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v as State;
  } catch (e) {
    // Only a missing file starts empty; a file that does not read is kept aside, not saved over.
    setAside(STATE_FILE(), e);
    return {};
  }
}

function writeState(state: State) {
  writeFileAtomic(STATE_FILE(), JSON.stringify(state, null, 2));
}

/** Copies tasks.json and events/ to backups/<time>/; returns that folder. */
function backup(): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(DATA_DIR, 'backups', `before-multiplayer-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const tasks = path.join(DATA_DIR, 'tasks.json');
  if (fs.existsSync(tasks)) fs.copyFileSync(tasks, path.join(dir, 'tasks.json'));
  const events = path.join(DATA_DIR, 'events');
  if (fs.existsSync(events)) fs.cpSync(events, path.join(dir, 'events'), { recursive: true });
  return dir;
}

export type MigrationResult = { multiplayer: boolean; admin: string | null; backup: string | null; owned: number; settings: boolean };

export async function runMigrations(): Promise<MigrationResult> {
  const result: MigrationResult = { multiplayer: false, admin: null, backup: null, owned: 0, settings: false };
  if (!isMultiplayer()) return result;
  result.multiplayer = true;

  // people.ts only returns valid people: the id is safe as a folder name.
  const admin = listPeople().find((x) => x.admin);
  if (!admin) {
    console.error('migrate: people.json has no admin; tasks keep no owner');
    return result;
  }
  result.admin = admin.id;

  const settingsFrom = path.join(DATA_DIR, 'settings.json');
  const settingsTo = path.join(DATA_DIR, 'people', admin.id, 'settings.json');
  let unowned = 0;
  migrateTasks((t) => {
    if (!t.owner) unowned++;
    return false;
  });
  const copySettings = fs.existsSync(settingsFrom) && !fs.existsSync(settingsTo);
  if (!unowned && !copySettings) return result;

  // The backup is made once, before the first change; later runs only finish what is missing.
  const state = readState();
  if (!state.multiplayer) {
    result.backup = backup();
    state.multiplayer = { backup: path.relative(DATA_DIR, result.backup), at: Date.now() };
    writeState(state);
  }

  result.owned = migrateTasks((t) => {
    if (t.owner) return false;
    t.owner = admin.id;
    return true;
  });
  if (copySettings) {
    fs.mkdirSync(path.dirname(settingsTo), { recursive: true });
    fs.copyFileSync(settingsFrom, settingsTo);
    result.settings = true;
  }
  if (result.owned || result.settings) console.error(`migrate: ${result.owned} tasks now belong to ${admin.id}${result.settings ? ', settings copied' : ''}`);
  return result;
}

/** Tasks pinned before pins per person: the one-for-all `pinned` becomes the owner's pin in `pins` ('' in single-user
 *  mode) once, written at once; a pin the owner already has in `pins` stays. Runs after runMigrations, so a task of a
 *  server that just became multiplayer has its owner first. COMPAT-UNTIL 2027-07-12: the one-for-all pin older servers saved */
export function migratePins(): number {
  return migrateTasks((t) => {
    if (!('pinned' in t)) return false;
    const owner = t.owner ?? '';
    if (t.pinned && !t.pins?.[owner]) t.pins = { ...t.pins, [owner]: t.pinned };
    delete t.pinned;
    return true;
  });
}

type OldUndoFields = { endedJobs?: Undo['jobs'] | null; endedRemindThen?: Undo['remind'] | null; archivedSideReminder?: Undo['sideReminder'] };

/** Tasks written before the Undo record: their three separate fields (`endedJobs`, `endedRemindThen`,
 *  `archivedSideReminder`) move into `undo` once, written at once. COMPAT-UNTIL 2027-07-01: undo fields saved by older versions */
export function migrateUndoFields(): number {
  return migrateTasks((task) => {
    const t = task as Task & OldUndoFields;
    if (!('endedJobs' in t) && !('endedRemindThen' in t) && !('archivedSideReminder' in t)) return false;
    const undo: Undo = { ...t.undo };
    if (t.endedJobs?.length) undo.jobs = t.endedJobs;
    if (t.endedRemindThen) undo.remind = t.endedRemindThen;
    if (t.archivedSideReminder) undo.sideReminder = t.archivedSideReminder;
    delete t.endedJobs;
    delete t.endedRemindThen;
    delete t.archivedSideReminder;
    if (Object.keys(undo).length) t.undo = undo;
    else delete t.undo;
    return true;
  });
}

/** The fixed Bots' defaults that were written into task.bot before #8470 (the first save of the Bot settings stored the
 *  name, face and description it showed; the web sent them through tr, so in the person's language too). */
const OLD_WA_JOB = 'Your personal assistant in WhatsApp: travel and bookings, reminders, mails and the daily summary. You talk to it there; it runs there.';
const OLD_INBOX_JOB = 'Goes through every new message of your Inbox: archives what your sorting rules say, writes drafts where a reply makes sense, and sums up what you need to know.';
/** The same description naming the messengers linked then ("in Telegram, WhatsApp"), and its first wording. */
const OLD_WA_JOB_SHAPE = /^Your personal assistant in [^:\n]{1,80}: travel and bookings, reminders, mails and the daily summary\. You talk to it (?:there|in [^;\n]{1,80}); it runs there\.$/;
const OLD_FIXED: Record<'whatsapp' | 'inbox', { name: string[]; face: string[]; job: string[] }> = {
  whatsapp: { name: ['Personal Assistant'], face: ['g:smile'], job: [OLD_WA_JOB] },
  inbox: { name: ['Inbox manager'], face: ['g:smile', 'g:inbox:blue'], job: [OLD_INBOX_JOB] },
};
/** An English text and what every UI language made of it. */
const inEveryLanguage = (texts: string[]) => new Set(texts.flatMap((t) => [t, ...Object.values(UI_DICTS).flatMap((d) => (d[t] ? [d[t]] : []))]));

/** Fixed Bots (the Personal Assistant, the Inbox manager) saved before #8470 kept a copy of the default name, face and
 *  description in task.bot, so the description said "in WhatsApp" for good after Telegram was linked. Those copies go
 *  once, written at once; what the person changed stays, and the Bot shows today's default (fixedBotOf in bots.ts).
 *  Remove after 2027-06-30. COMPAT-UNTIL 2027-07-01: fixed Bots saved with a copy of the old defaults */
export function migrateFixedBotDefaults(): number {
  const old = Object.fromEntries(Object.entries(OLD_FIXED).map(([ch, o]) => [ch, { name: inEveryLanguage(o.name), face: new Set(o.face), job: inEveryLanguage(o.job) }]));
  return migrateTasks((t) => {
    const was = t.channel ? old[t.channel] : undefined;
    if (!was || !t.bot) return false;
    const bot: Record<string, unknown> = t.bot;
    let changed = false;
    for (const k of ['name', 'face', 'job'] as const) {
      const v = bot[k];
      if (typeof v !== 'string' || !(was[k].has(v) || (k === 'job' && t.channel === 'whatsapp' && OLD_WA_JOB_SHAPE.test(v)))) continue;
      delete bot[k];
      changed = true;
    }
    return changed;
  });
}
