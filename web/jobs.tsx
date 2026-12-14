// A workflow's scheduled runs from the web: Run now, Pause and Resume (server: run-job, pause-job, resume-job in
// routes/tasks.ts). The panel's Scheduled list and Bot settings show the buttons; ⇧F and ⇧Z (App.tsx) and ⌘K run them.
import { useState } from 'react';
import { api, type Task, type WorkflowJob } from './api.ts';
import { isMine } from './team.ts';
import { Button } from './ui.tsx';
import { t, t as tr, useT } from './i18n.ts';

const flash = (m: string) => window.dispatchEvent(new CustomEvent('taskdesk:flash', { detail: m }));

/** Run now: a wake-up at once, without the gate; the schedule stays. */
export function runJobNow(task: Task, job: WorkflowJob) {
  if (task.busy) return flash(tr('The agent is working: run it when this turn has ended.'));
  return api.runJob(task.id, job.id).then(
    () => flash(tr('Run started.')),
    (e: Error) => flash(e.message),
  );
}

/** Pause or resume one scheduled run. */
export function toggleJob(task: Task, job: WorkflowJob) {
  return (job.paused ? api.resumeJob(task.id, job.id) : api.pauseJob(task.id, job.id)).then(
    () => flash(job.paused ? tr('Resumed.') : tr('Paused: it does not run until you resume it.')),
    (e: Error) => flash(e.message),
  );
}

/** ⇧Z: pauses every run of the task, or resumes them all when all are paused. */
export function toggleAllJobs(task: Task) {
  const jobs = task.workflow?.jobs ?? [];
  if (!jobs.length) return flash(tr('This task has no scheduled runs.'));
  const resume = jobs.every((j) => j.paused);
  const todo = jobs.filter((j) => !!j.paused === resume);
  Promise.all(todo.map((j) => (resume ? api.resumeJob(task.id, j.id) : api.pauseJob(task.id, j.id)))).then(
    () => flash(resume ? tr('Scheduled runs resumed.') : tr('Scheduled runs paused.')),
    (e: Error) => flash(e.message),
  );
}

/** ⇧F: runs the job that is due next now (a paused one only when all are paused). */
export function runNextNow(task: Task) {
  const jobs = task.workflow?.jobs ?? [];
  const job = [...jobs].sort((a, b) => Number(!!a.paused) - Number(!!b.paused) || a.nextRunAt - b.nextRunAt)[0];
  if (!job) return flash(tr('This task has no scheduled runs.'));
  runJobNow(task, job);
}

/** Why a job is paused: by hand, or after failed runs (countFailure in runner.ts). */
export const pausedTip = (j: WorkflowJob) => ((j.failures ?? 0) >= 3 ? t('Paused after {n} failed runs in a row', { n: j.failures ?? 0 }) : t('Paused: it does not run until you resume it'));

/** The two buttons of one scheduled run. */
export function JobButtons({ task, job }: { task: Task; job: WorkflowJob }) {
  const tr = useT();
  const mine = isMine(task);
  // The button whose call runs shimmers until the answer comes.
  const [working, setWorking] = useState<'run' | 'pause' | null>(null);
  const go = (what: 'run' | 'pause', f: () => unknown) => {
    if (working) return;
    setWorking(what);
    void Promise.resolve(f()).finally(() => setWorking(null));
  };
  return (
    <span className="job-btns">
      <Button variant="ghost" size="sm" className="link-btn" busy={working === 'run'} disabled={!mine || !!task.busy} data-tip={task.busy ? tr('The agent is working') : tr('Run now: a run at once, without the gate; the schedule stays · ⇧F')} onClick={() => go('run', () => runJobNow(task, job))}>
        {tr('Run now')}
      </Button>
      <Button variant="ghost" size="sm" className="link-btn" busy={working === 'pause'} disabled={!mine} data-tip={job.paused ? tr('Resume: it runs on its schedule again · ⇧Z') : tr('Pause: no runs until you resume it · ⇧Z')} onClick={() => go('pause', () => toggleJob(task, job))}>
        {job.paused ? tr('Resume') : tr('Pause')}
      </Button>
    </span>
  );
}
