// Approval requests (website logins, cards, 1Password changes, protected connectors, SMS codes, the Mac guard) never
// run out by time: each stays open until the person approves or denies it. They close with their task instead: when
// it is archived, deleted or handed over to another person (handover.ts), its open requests close, and its website
// logins, cards, protected-connector accesses and SMS codes end, and card commands queued for a computer that was away
// do not run. A Mac guard grant already made stays until its own
// end (it was signed for a time, often for every task; only End now (on the phone, the Mac or in the app) ends it early). A task
// that comes back from the archive asks again when it needs something.
import { getTask, listTasks, onChange, type Task } from './store.ts';
import { endTaskLogins, openLoginTaskIds } from './sitelogins.ts';
import { endTaskGrants, openGrantTaskIds } from './vault.ts';
import { endTaskSms, openSmsTaskIds } from './smscode.ts';
import { closeUnpairedMacRequests, endTaskMacGrants, openMacTaskIds } from './macguard.ts';
import { endTaskMacQueue } from './macchannel.ts';

/** The tasks with an open approval request or a running approval (website logins and cards, protected connectors,
 *  SMS codes, the Mac guard). */
export function openApprovalTaskIds(): Set<string> {
  const ids = new Set<string>();
  for (const list of [openLoginTaskIds, openGrantTaskIds, openSmsTaskIds, openMacTaskIds]) {
    try {
      for (const id of list()) ids.add(id);
    } catch {
      // a store that cannot be read counts as none
    }
  }
  return ids;
}

/** Closes the task's open requests and ends its approvals; returns how many it closed or ended. */
export function endTaskApprovals(taskId: string): number {
  let n = 0;
  for (const end of [endTaskLogins, endTaskGrants, endTaskSms, endTaskMacGrants, endTaskMacQueue]) {
    try {
      n += end(taskId);
    } catch (e) {
      console.log(`[approvals] ${taskId}: ${(e as Error).message}`);
    }
  }
  return n;
}

let watching = false;
/** Follows the tasks (store.ts `onChange`): the move into the archive, or a delete, closes the task's requests. Only
 *  the move: an archived task's workflow runs go on and may still ask (and wait) for an approval. */
export function watchTaskApprovals() {
  if (watching) return;
  watching = true;
  const status = new Map(listTasks().map((t) => [t.id, t.status]));
  closeAtStart();
  onChange((msg) => {
    const m = msg as { type?: string; task?: Task; id?: string };
    if (m.type === 'task' && m.task) {
      const was = status.get(m.task.id);
      status.set(m.task.id, m.task.status);
      if (m.task.status === 'archived' && was !== undefined && was !== 'archived') endTaskApprovals(m.task.id);
    } else if (m.type === 'task-deleted' && m.id) {
      status.delete(m.id);
      endTaskApprovals(m.id);
    }
  });
}

/** At start: what the watch could not see while the service was down. Requests of a task that is gone or archived
 *  close (an archived task with a running workflow keeps them: its runs may still ask), and Mac guard requests for a
 *  Mac that is no longer paired. */
export function closeAtStart(): number {
  let n = 0;
  try {
    n += closeUnpairedMacRequests();
  } catch (e) {
    console.log(`[approvals] Mac requests: ${(e as Error).message}`);
  }
  const ids = new Set([...openLoginTaskIds(), ...openGrantTaskIds(), ...openSmsTaskIds(), ...openMacTaskIds()]);
  for (const id of ids) {
    const t = getTask(id);
    const workflow = t?.workflow?.jobs?.some((j) => !j.paused);
    if (!t || (t.status === 'archived' && !workflow)) n += endTaskApprovals(id);
  }
  if (n) console.log(`[approvals] closed ${n} open request(s) of archived or deleted tasks at start`);
  return n;
}
