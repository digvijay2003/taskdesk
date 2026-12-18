// Keeps this computer's Dreamshift jobs going (macOS launchd): the service (dev.taskdesk.service, it also carries the
// link a Dreamshift server uses to reach this computer) and the 5-minute update (dev.taskdesk.update).
//
// Why the app watches them: on some Macs launchd loads a job but does not start it by itself (seen on macOS 15: a
// KeepAlive service that ended with exit 0 stayed "not running", and the update job's StartInterval never fired, runs
// stayed at 1). The computer then stayed offline until someone ran `launchctl kickstart` by hand. A kickstart does
// start them, so the app (a normal app launchd does not hold back) does it: the service at once when it is loaded but
// not running, the update job when it has not run for 3 of its intervals.

/** What `launchctl print gui/<uid>/<label>` says about a job (null: the job is not loaded). */
function parsePrint(text) {
  if (!text) return null;
  const state = /^\s*state = (.+)$/m.exec(text)?.[1]?.trim() ?? '';
  const runs = Number(/^\s*runs = (\d+)$/m.exec(text)?.[1] ?? NaN);
  return { running: state === 'running', runs: Number.isFinite(runs) ? runs : null };
}

/** The service is loaded but not running: start it (kickstart without -k only starts a job that is not running). */
const serviceNeedsStart = (job) => !!job && !job.running;

/**
 * The update job has not started for `intervals` of its period: start it. `seen` is what the last check remembered
 * ({runs, at}); returns the next one and whether to kickstart now. A job that is running counts as a run.
 */
function updateCheck(job, seen, now, { periodMs = 300_000, intervals = 3 } = {}) {
  if (!job) return { seen: null, start: false };
  if (job.running || !seen || job.runs !== seen.runs) return { seen: { runs: job.runs, at: now }, start: false };
  if (now - seen.at < periodMs * intervals) return { seen, start: false };
  return { seen: { runs: job.runs, at: now }, start: true };
}

module.exports = { parsePrint, serviceNeedsStart, updateCheck };
