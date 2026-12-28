// The people an admin added in Settings › Team who have not joined yet (addperson.ts, routes/peopleadmin.ts): the row
// shows "Invited" and, on a Dreamshift network server, the invite link with its time left until they join. A person joins
// with their first sign-in (an app window of theirs connects, index.ts) or their first device on the network (the
// Team page looks). People added before this list existed, or by hand with add-person.sh, are never on it: they count
// as joined.
//
// One small file in the service's own folder, <data>/people/invited.json (0600): { <id>: { name, admin, at, rid?, code?,
// expires? } }. The invite link is a secret for 30 minutes (whoever uses it joins as that person), like the status file
// root writes; it goes only to admins (GET /api/people-admin).
import fs from 'node:fs';
import path from 'node:path';
import { PEOPLE_DIR, PEOPLE_STATUS, addStatus, type AddStatus } from './addperson.ts';
import { getPerson, reloadPeopleLive } from './people.ts';

export type Invited = {
  name: string;
  admin: boolean;
  /** When the admin clicked Add, ms. */
  at: number;
  /** The add request (addperson.ts writeRequest): its status names it. */
  rid?: string;
  /** The newest invite link and when it ends, ms (Dreamshift network only). */
  code?: string;
  expires?: number;
};

const FILE = () => path.join(PEOPLE_DIR, 'invited.json');
let cache: Record<string, Invited> | null = null;

function read(): Record<string, Invited> {
  if (cache) return cache;
  let out: Record<string, Invited> = {};
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), 'utf8')) as unknown;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, v] of Object.entries(raw as Record<string, Partial<Invited>>)) {
        if (!/^[a-z][a-z0-9-]{0,29}$/.test(id) || !v || typeof v.name !== 'string' || typeof v.at !== 'number') continue;
        out[id] = {
          name: v.name.slice(0, 60),
          admin: v.admin === true,
          at: v.at,
          ...(typeof v.rid === 'string' ? { rid: v.rid } : {}),
          ...(typeof v.code === 'string' && typeof v.expires === 'number' ? { code: v.code, expires: v.expires } : {}),
        };
      }
    }
  } catch {
    out = {};
  }
  cache = out;
  return out;
}

function write(all: Record<string, Invited>): void {
  cache = all;
  try {
    fs.mkdirSync(PEOPLE_DIR, { recursive: true });
    const tmp = `${FILE()}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, FILE());
  } catch (e) {
    console.error(`taskdesk: could not write ${FILE()} (${(e as Error).message})`);
  }
}

/** Everyone invited and not joined yet. */
export const invitedList = (): Record<string, Invited> => ({ ...read() });
export const isInvited = (id: string): boolean => id in read();

/** The admin's Add: the person shows at once, before root has made their account. */
export function noteInvited(id: string, entry: Invited): void {
  write({ ...read(), [id]: entry });
}

/** A new invite link for a person still invited (root's first one, or the admin's New link). */
export function setInviteCode(id: string, code: string, expires: number): void {
  const all = read();
  if (!all[id]) return;
  write({ ...all, [id]: { ...all[id], code, expires } });
}

/** The person signed in or joined with a device (or was removed, or their add failed): off the list. Cheap when they
 *  are not on it (every app window that connects asks). Returns whether they were. */
export function dropInvited(id: string | null): boolean {
  if (!id) return false;
  const all = read();
  if (!all[id]) return false;
  const { [id]: _gone, ...rest } = all;
  write(rest);
  return true;
}

/** An invite link lasts as long as root's (mesh.sh --join) and the app's (mesh.ts): 30 minutes. */
export const INVITE_MS = 30 * 60_000;
/** An add whose root run never came (the unit broken): its row goes after this. */
const STALE_MS = 30 * 60_000;

/**
 * Reads root's status and acts on it, at most once per change: an add that is done means people.json has the person,
 * so the service reads it again (no restart; reloadPeopleLive keeps the people read before if the file is half
 * written) and the invite link goes to the invited person's row; a failed add takes the row away again (the page shows
 * the failure). Called by the Team page's GET and by the watch on the status folder (watchAddStatus). Returns the status.
 */
export function syncAddStatus(now = Date.now()): AddStatus {
  const st = addStatus();
  const all = read();
  if (st.kind !== 'remove' && st.id) {
    const e = all[st.id];
    const ours = !!e && !!st.rid && e.rid === st.rid;
    if (st.state === 'done') {
      if (!getPerson(st.id)) reloadPeopleLive();
      // Root's first link, unless the admin made a newer one already.
      if (ours && st.code && !e.code) setInviteCode(st.id, st.code, (st.at ?? now) + INVITE_MS);
    } else if (st.state === 'failed' && ours) {
      dropInvited(st.id);
    }
  }
  // Rows of adds that never ran.
  for (const [id, e] of Object.entries(read())) if (!getPerson(id) && now - e.at > STALE_MS && !(st.rid === e.rid && st.state === 'running')) dropInvited(id);
  return st;
}

/** Watches root's status folder, so a done add is in people.json for everyone within a moment, whether or not an admin
 *  has the Team page open. Returns a stop function (nothing to watch: a no-op). */
export function watchAddStatus(onChange: (st: AddStatus) => void = () => {}): () => void {
  let timer: NodeJS.Timeout | null = null;
  let w: fs.FSWatcher;
  try {
    w = fs.watch(path.dirname(PEOPLE_STATUS), (_ev, file) => {
      if (file && !String(file).startsWith('status')) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        try {
          onChange(syncAddStatus());
        } catch (e) {
          console.error(`taskdesk: people status (${(e as Error).message})`);
        }
      }, 100);
    });
  } catch {
    return () => {};
  }
  w.on('error', () => w.close());
  return () => {
    if (timer) clearTimeout(timer);
    w.close();
  };
}

/** For tests: forget what was read. */
export function resetInvitedForTest(): void {
  cache = null;
}
