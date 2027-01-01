// Update Now on a paired computer, started from the person's phone or the web (Settings › Maintenance › Your
// computers; POST /api/mac/update → macchannel.ts updateComputerNow → the named action taskdesk.update). The computer
// updates its own install the way its own Update Now does, and tells the server each step, so the phone and the web
// show the same steps (web/updateprogress.ts) as the computer's own window:
// - a Mac that runs ~/.taskdesk/app: scripts/update-mac.sh --now (a launchd job of its own), whose steps go into
//   ~/.taskdesk/update-progress.json; the Mac's service reads that file (macagent.ts) and passes each step on;
// - the Mac app that carries the service (TASKDESK_DESKTOP): the app's own updater (Squirrel.Mac); the service leaves a
//   request in ~/.taskdesk/update-request.json, the app takes it (electron/main.cjs) and writes its steps into the same
//   progress file;
// - the desktop app on Windows and Linux (electron/computeragent.cjs): its updater (electron/updater.cjs) directly. A
//   Linux .deb or .rpm is updated by the system's package manager: the app only says so.
// Pure parts, tested in computerupdate.test.ts.
import { clip } from '../shared/text/clip.ts';

export type FeedWhere = 'mac' | 'windows';
export type ComputerFeed = { where: FeedWhere; phase: string; percent?: number; received?: number; total?: number; version?: string; message?: string; at: number };

export const UPDATE_PHASES = ['starting', 'downloading', 'installing', 'building', 'restarting', 'app', 'finishing', 'ready', 'latest', 'failed'] as const;
const ENDS = ['ready', 'latest', 'failed'];
/** A step older than this belongs to an update that is over (or was dropped halfway): not shown any more. */
export const FEED_FRESH_MS = 30 * 60_000;

const num = (v: unknown, max = Number.MAX_SAFE_INTEGER) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : undefined);

/**
 * One update step as a computer reports it (its progress file, or the desktop app's own step), checked: a known phase,
 * numbers in range, short text; `at` in ms (a progress file writes seconds). Null for anything odd or a step older than
 * FEED_FRESH_MS.
 */
export function cleanFeed(raw: unknown, now = Date.now()): ComputerFeed | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.phase !== 'string' || !(UPDATE_PHASES as readonly string[]).includes(r.phase)) return null;
  const atRaw = num(r.at);
  const at = atRaw === undefined ? now : atRaw < 1e12 ? atRaw * 1000 : atRaw;
  if (now - at > FEED_FRESH_MS || at - now > 5 * 60_000) return null;
  const f: ComputerFeed = { where: r.where === 'windows' ? 'windows' : 'mac', phase: r.phase, at };
  const pct = num(r.percent, 100);
  if (pct !== undefined) f.percent = pct;
  const received = num(r.received);
  const total = num(r.total);
  if (received !== undefined && total !== undefined && total > 0) Object.assign(f, { received, total });
  if (typeof r.version === 'string' && /^[\w.+-]{1,40}$/.test(r.version)) f.version = r.version;
  if (typeof r.message === 'string' && r.message.trim()) f.message = clip(r.message.replace(/[\u0000-\u001f\u007f]/g, ' ').trim(), 300);
  return f;
}

/** The update ended (the new version runs, nothing to do, or it stopped). */
export const feedEnded = (f: { phase: string } | null | undefined) => !!f && ENDS.includes(f.phase);

/** Whether the apps still show this step: while the update runs (at most FEED_FRESH_MS), and an ended one for a
 *  moment after (the result: "Updated", "Up to date"; a failure a little longer, to read why). */
export function shownFeed(f: ComputerFeed | null | undefined, now = Date.now()): boolean {
  if (!f) return false;
  const age = now - f.at;
  if (!feedEnded(f)) return age < FEED_FRESH_MS;
  return age < (f.phase === 'failed' ? 10 * 60_000 : 60_000);
}

/** What the computer answered to Update now (the action's output, JSON `{state}`): started, nothing to do, or the
 *  system's package manager updates it (a Linux .deb or .rpm). */
export type UpdateAnswer = 'started' | 'latest' | 'package';
export function answerOf(output: string): UpdateAnswer {
  try {
    const s = (JSON.parse(output) as { state?: unknown }).state;
    return s === 'latest' || s === 'package' ? s : 'started';
  } catch {
    return 'started';
  }
}
