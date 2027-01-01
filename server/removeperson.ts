// Removing a person from a shared server (Settings › Team › Remove from server; routes/peopleadmin.ts checks who may:
// an admin's own click, never themselves, never the last admin, never an agent).
//
// What the service does itself, at once (it may):
//   1. takes them out of people.json: no phone token or Dreamshift network device signs in as them any
//      more, and their open app windows close (people.ts dropPerson, index.ts);
//   2. stops their working tasks and pauses their scheduled jobs (a task of a person who is not in people.json cannot
//      run anyway; paused, the jobs stay as they were and show why nothing ran); their chats leave them as in a
//      handover (handover.ts ownerLeaves: sessions, waits, wake-ups, a reminder's follow-up, what they approved) and
//      their queued Care repairs drop: nothing in them goes on by itself, so no clock needs a check for a removed owner;
//      They also leave other people's Bots, and a handover to them ends (releaseChats);
//   3. deletes their phone token (its streams end), forgets their phones' and browsers' notification sign-ups (nothing
//      is pushed to them any more, push.ts and webpush.ts also check people.json at send time) and takes their devices
//      off the Dreamshift network;
//   4. leaves the root part as a request (addperson.ts writeRequest, kind "remove"): scripts/remove-person.sh stops and
//      disables their connector gateway, takes their Linux user off the wrapper's lists (no task can run as them),
//      ends what still runs as that user and locks it.
// What stays: their tasks and chats (admins can still open them), their files in /home/td-<id> with the Linux user
// (locked), so nothing of theirs is lost; an admin deletes the home by hand when it is no longer needed.
import crypto from 'node:crypto';
import { addStatus, requestWaiting, writeRequest } from './addperson.ts';
import { removePersonDevices } from './mesh.ts';
import { dropMobileToken } from './mobile.ts';
import { forgetPhones } from './push.ts';
import { forgetBrowsers } from './webpush.ts';
import { dropPerson, getPerson, isMultiplayer, onPeopleRead } from './people.ts';
import { getTask, listTasks, updateTask, type Task } from './store.ts';
import { queuedRepairs, setRepair } from './care.ts';
import { stop } from './runner.ts';
import { withoutPeople } from './bots.ts';
import { holdsForOwner, ownerLeaves, syncOfferCard } from './handover.ts';
import { dropStaleGrants } from './vaultmcp.ts';

export type RemoveResult =
  | { ok: true; id: string; name: string; rid?: string; stopped: number; paused: number; devices: number; note?: string }
  | { ok: false; status: number; error: string };

/** A root run that never ended (the machine restarted under it) does not block for ever. */
const RUN_STALE_MS = 30 * 60_000;

/** Takes people who are gone off everyone's Bots (a Bot with no manager asks its owner) and ends the handovers to them,
 *  also an accepted one that waits for its turn to end: the chat stays with its owner. */
function releaseChats(gone: (id: string) => boolean): void {
  const left: Task[] = [];
  for (const t of listTasks()) {
    if (t.bot && [t.bot.manager, ...(t.bot.team ?? [])].some((p) => p && gone(p))) {
      updateTask(t.id, { bot: withoutPeople(t.bot, gone) });
      left.push(t);
    }
    if (t.ownerOffer && gone(t.ownerOffer.to)) {
      updateTask(t.id, { ownerOffer: null });
      syncOfferCard(t.id);
    }
  }
  // Last: it writes the vault's file, and when that fails no chat may still go to someone who is gone.
  for (const t of left) dropStaleGrants(t);
}

/** One chat of a person who is no longer on the server: a turn or wait in Working stops, its scheduled jobs pause (they
 *  stay as they were and show why nothing ran) and it leaves them as in a handover (handover.ts ownerLeaves): nothing
 *  in it goes on by itself, so no clock needs a check for a removed owner. */
function leaveGone(t: Task, now: number): void {
  if (t.status === 'working' || t.busy) stop(t.id);
  const jobs = t.workflow?.jobs;
  const live = jobs?.some((j) => !j.paused);
  ownerLeaves(getTask(t.id) ?? t, live ? { workflow: { ...t.workflow, jobs: jobs!.map((j) => (j.paused ? j : { ...j, paused: now })) } } : {});
}

/** The chats of people who are not in people.json leave them, once, and their queued Care repairs drop: at a removal,
 *  at the start (someone taken out by hand) and whenever people.json is read again while the service runs. Only
 *  chats that still hold something are written. Returns how many chats left. */
export function leaveGoneOwners(now = Date.now()): number {
  if (!isMultiplayer()) return 0;
  let n = 0;
  for (const t of listTasks()) {
    if (!t.owner || getPerson(t.owner)) continue;
    if (!holdsForOwner(t) && t.status !== 'working' && !t.busy && !t.workflow?.jobs?.some((j) => !j.paused)) continue;
    leaveGone(t, now);
    n++;
  }
  try {
    for (const { person, failure } of queuedRepairs()) if (person && !getPerson(person)) setRepair(person, failure.id, 'dropped', 'the chat’s owner is no longer on this server', now);
  } catch (e) {
    console.error(`care: ${(e as Error).message}`);
  }
  return n;
}
onPeopleRead(() => leaveGoneOwners());

export async function removePerson(id: string, now = Date.now()): Promise<RemoveResult> {
  const person = getPerson(id);
  if (!person) return { ok: false, status: 404, error: 'This person is not on this server.' };
  const st = addStatus();
  // One change of the people at a time: the root part of this removal must not wait behind another run.
  if (requestWaiting() || (st.state === 'running' && now - (st.at ?? 0) < RUN_STALE_MS))
    return { ok: false, status: 409, error: 'Another change to the people on this server is running. Wait until it is done.' };

  // What step 2 will stop and pause, for the answer.
  const theirs = listTasks().filter((t) => t.owner === id);
  const stopped = theirs.filter((t) => t.status === 'working' || t.busy).length;
  const paused = theirs.reduce((n, t) => n + (t.workflow?.jobs?.filter((j) => !j.paused).length ?? 0), 0);

  // 1. Access first: from here on nothing signs in as them.
  if (!dropPerson(id)) return { ok: false, status: 500, error: 'Dreamshift could not change people.json.' };

  // 2. Their chats leave them (people.json read again does it already; once more, as that runs in a hook). Nothing is
  //    deleted.
  const notes: string[] = [];
  try {
    leaveGoneOwners(now);
  } catch (e) {
    notes.push(`Their chats: ${(e as Error).message}`);
  }

  try {
    releaseChats((p) => p === id);
  } catch (e) {
    notes.push(`Other people's Bots: ${(e as Error).message}`);
  }

  // 3. Their phone and their network devices.
  try {
    dropMobileToken(id);
  } catch (e) {
    notes.push(`Phone token: ${(e as Error).message}`);
  }
  try {
    forgetPhones(id);
  } catch (e) {
    notes.push(`Phone notifications: ${(e as Error).message}`);
  }
  try {
    forgetBrowsers(id);
  } catch (e) {
    notes.push(`Browser notifications: ${(e as Error).message}`);
  }
  let devices = 0;
  try {
    devices = await removePersonDevices(id);
  } catch (e) {
    notes.push(`Dreamshift network: ${(e as Error).message}`);
  }

  // 4. The root part.
  let rid: string | undefined;
  if (st.installed) {
    rid = crypto.randomBytes(8).toString('hex');
    try {
      writeRequest({ kind: 'remove', rid, id, name: person.name });
    } catch (e) {
      rid = undefined;
      notes.push((e as Error).message);
    }
  }
  if (!rid) notes.push(`An admin runs sudo scripts/remove-person.sh ${id} on the server to stop their connector gateway and lock their Linux user.`);
  return { ok: true, id, name: person.name, ...(rid ? { rid } : {}), stopped, paused, devices, ...(notes.length ? { note: notes.join(' ') } : {}) };
}
