#!/usr/bin/env node
// Every compat path has an end date. Code that only exists for another version of Dreamshift (an app newer or older
// than its server, a desktop app or kit older than the service, a renamed path or env name that keeps working) carries
// one comment marker, the same in TypeScript, JavaScript, Swift, Kotlin and shell:
//
//   // COMPAT-UNTIL 2027-07-05: phone apps before the sign-in form (POST /api/accounts/:id/relogin)
//
// The date is the last day the path may still be needed: from the day after, it may go, and the check turns red. A
// runtime constant that switches the path off (`now < X_UNTIL`) may end earlier; the marker is then on or after the
// constant's last day, never before it. The text after the colon says which older side it serves. This
// check finds every marker in the tracked files (git grep; Markdown describes the rule, *.bundle.js are generated
// copies) and
// - fails once a date has passed (the day after it), or when a marker has no valid date, no reason, a date on a
//   Sunday or Wednesday (its first red day would be a Monday or Thursday, the release days) or on a Friday or Saturday
//   (red over the weekend into Monday), a date more than two years ahead, or is misspelt (COMPAT_UNTIL, compat-until in
//   a comment, no space before the date). Best is a Monday or Tuesday (red first on a work day well before Thursday's
//   release); a Thursday passes too;
// - warns, without failing, for every marker due within the next 30 days, so its path goes in a normal pull request
//   and not in the one that happens to run on the day after (in GitHub Actions also as a ::warning annotation).
// On a failure: remove the path (and its marker), or, when the older side is really still out there, move the date and
// say why in the pull request.
//
// Every date is a UTC day: "today" is the date in UTC, not the local one (in Central Europe the check moves to the next
// day at 01:00, in summer 02:00), and a marker's date counts until the end of that UTC day.
//
//   node scripts/compat-until.mjs [--today YYYY-MM-DD] [--warn]
//
// CI runs it in a step of its own (ci.yml, "Compat paths within their end date"): exit 0 when every marker is valid and
// not past (warnings included), 1 when one is not. `pnpm typecheck` runs it with --warn: there every problem is only a
// warning and the exit is 0, so a date that passes never turns a typecheck red, locally or in unrelated work. On a
// release/* branch "today" is the UTC day of the commit where the branch left master (`git merge-base <branch>
// origin/master`; without origin/master its newest commit's day): its code is that day's, so a hotfix cherry-picked
// onto it after a date does not turn it red. Which branch that is (`branchFor`): on a push the pushed branch
// (GITHUB_REF_NAME); on a pull request the branch it goes into (GITHUB_BASE_REF; GITHUB_REF_NAME is `<n>/merge` there),
// so a hotfix pull request into release/X.Y counts that branch's day, the one way onto it; in a merge queue run the
// branch in its `gh-readonly-queue/<branch>/…` name; outside GitHub Actions the checked-out branch.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TAG = 'COMPAT-UNTIL';
/** Days ahead a marker is announced; the furthest a date may be. */
export const WARN_DAYS = 30;
export const MAX_YEARS = 2;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = ['scripts/compat-until.mjs', 'scripts/compat-until.test.mjs'];
/** The tag and its misspellings (COMPAT_UNTIL, compat-until, Compat Until), never part of a longer name; a date right
 *  after it (COMPAT-UNTIL2027-07-05) is found too, as a marker without its space. */
const ANY = /(?<![\w-])compat[-_ ]?until(?![a-z_-])/gi;
const COMMENT = /(\/\/|\/\*|^\s*\*|#|<!--)/;
/** Why a date on these days is refused: its first red day (the day after) is a release day (Monday, Thursday) or a
 *  weekend day nobody fixes it on before Monday's release. Allowed: Monday, Tuesday (best) and Thursday, whose first red
 *  day is a work day with no release on it. */
const BAD_DAYS = {
  0: 'a Sunday: the check would turn red on Monday, a release day',
  3: 'a Wednesday: the check would turn red on Thursday, a release day',
  5: 'a Friday: the check would turn red on Saturday and stay red over the weekend into Monday, a release day',
  6: 'a Saturday: the check would turn red on Sunday and stay red into Monday, a release day',
};

/** The day `n` days after `day` (YYYY-MM-DD). */
const plusDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** One marker's text from the tag on: its date and reason, or what is wrong with it. */
function parseOne(text) {
  const m = /^COMPAT-UNTIL (\d{4})-(\d{2})-(\d{2}): *(.*)$/.exec(text.replace(/\s*(\*\/|-->).*$/, ''));
  if (!m) return { error: `needs "${TAG} YYYY-MM-DD: why"` };
  const [, y, mo, d, why] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d));
  if (date.getUTCFullYear() !== +y || date.getUTCMonth() !== +mo - 1 || date.getUTCDate() !== +d) return { error: `${y}-${mo}-${d} is no date` };
  if (!why.trim()) return { error: 'says no reason after the date' };
  const bad = BAD_DAYS[date.getUTCDay()];
  if (bad) return { error: `${y}-${mo}-${d} is ${bad}; pick a Monday or Tuesday` };
  return { date: `${y}-${mo}-${d}`, why: why.trim() };
}

/** Every marker on one line (a line may hold several), each its date and reason or what is wrong with it. [] when the
 *  line has none. A misspelt tag counts only in a comment and right before a date, so a constant named COMPAT_UNTIL is
 *  none, nor is prose about one ("see COMPAT_UNTIL: 2027-06-30"). */
export function parse(line) {
  const misspelt = (m) => m[0] !== TAG && /^\s*\d/.test(line.slice(m.index + m[0].length)) && COMMENT.test(line.slice(0, m.index));
  const at = [...line.matchAll(ANY)].filter((m) => m[0] === TAG || misspelt(m));
  return at.map((m, i) => m[0] === TAG
    ? parseOne(line.slice(m.index, at[i + 1]?.index).replace(/[\s;,.]+$/, ''))
    : { error: `"${m[0]}" is misspelt: write ${TAG}` });
}

/** The errors and warnings of git grep's `file:line:text` hits on `today` (YYYY-MM-DD), one line each. */
export function problems(hits, today) {
  const errors = [];
  const warnings = [];
  const soon = plusDays(today, WARN_DAYS);
  const latest = `${+today.slice(0, 4) + MAX_YEARS}${today.slice(4)}`;
  for (const hit of hits) {
    const m = /^(.+?):(\d+):(.*)$/.exec(hit);
    if (!m) continue;
    for (const p of parse(m[3])) {
      const where = `${m[1]}:${m[2]}`;
      if (p.error) errors.push(`${where}: ${TAG} ${p.error}`);
      else if (p.date < today) errors.push(`${where}: compat path due since ${plusDays(p.date, 1)} (${p.why}). Remove it, or move the date with a reason in the PR.`);
      else if (p.date > latest) errors.push(`${where}: ${TAG} ${p.date} is more than ${MAX_YEARS} years ahead (${p.why}). Pick the day the older side is really gone.`);
      else if (p.date <= soon) warnings.push(`${where}: ${p.date} (${p.why})`);
    }
  }
  return { errors, warnings };
}

/** A warning line (`file:line: text`) as a GitHub Actions annotation on that line. */
export function annotation(warning) {
  const [, file, line, text] = /^(.+?):(\d+): (.*)$/.exec(warning) ?? [, '', '', warning];
  const esc = (v) => v.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  return file ? `::warning file=${esc(file).replace(/[:,]/g, (c) => (c === ':' ? '%3A' : '%2C'))},line=${line},title=Compat path due soon::${esc(`Due ${text}. Remove it before the date.`)}` : `::warning::${esc(text)}`;
}

/** The marker lines (and misspelt ones) of the tracked files under `root`, as `file:line:text`. */
export function markers(root = ROOT) {
  const r = spawnSync('git', ['grep', '-nIiE', '--no-color', 'compat[-_ ]?until', '--', '.', ':!*.md', ':!*.bundle.js', ...SELF.map((f) => `:!${f}`)], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status === 1) return [];
  if (r.status !== 0) throw new Error(`git grep: ${(r.stderr || '').trim()}`);
  return r.stdout.split('\n').filter(Boolean);
}

/** The day the check counts as today: the UTC day of `now`, or on a release/* `branch` its commit day (`commitDay`). */
export function todayFor({ branch = '', commitDay = '', now = new Date() } = {}) {
  if (branch.startsWith('release/') && /^\d{4}-\d{2}-\d{2}$/.test(commitDay)) return commitDay;
  return now.toISOString().slice(0, 10);
}

/** The branch the check runs for and the ref whose fork from master is a release branch's day, from the GitHub
 *  Actions `env` (GITHUB_EVENT_NAME, GITHUB_BASE_REF, GITHUB_REF_NAME, GITHUB_REF_TYPE); `local()` gives the
 *  checked-out branch outside GitHub Actions. A pull request or queue run counts the branch it goes into, measured on
 *  that branch itself (`origin/<branch>`), never on the change it brings; a push its own HEAD. `branch` '' when none. */
export function branchFor(env = {}, local = () => '') {
  if (!env.GITHUB_ACTIONS) return { branch: local(), ref: 'HEAD' };
  const into = (branch) => (branch ? { branch, ref: `origin/${branch}` } : { branch: '', ref: 'HEAD' });
  if (env.GITHUB_EVENT_NAME === 'pull_request' || env.GITHUB_EVENT_NAME === 'pull_request_target') return into(env.GITHUB_BASE_REF ?? '');
  if (env.GITHUB_EVENT_NAME === 'merge_group') return into(/^gh-readonly-queue\/(.+)\/pr-\d+-[0-9a-f]+$/.exec(env.GITHUB_REF_NAME ?? '')?.[1] ?? '');
  return { branch: env.GITHUB_REF_TYPE === 'branch' ? env.GITHUB_REF_NAME ?? '' : '', ref: 'HEAD' };
}

/** The UTC day (YYYY-MM-DD) of a commit time in seconds (`git log --format=%ct`); '' when it is none. */
export function utcDay(seconds) {
  return /^\d+$/.test(String(seconds ?? '').trim()) ? new Date(+seconds * 1000).toISOString().slice(0, 10) : '';
}

/** The commit day (UTC) where `ref` under `root` left origin/master, else (no origin/master) of its newest commit;
 *  HEAD when `ref` is not there; '' when git cannot say. */
export function commitDayOf(root = ROOT, ref = 'HEAD') {
  const git = (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' }).stdout?.trim() ?? '';
  const at = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`) ? ref : 'HEAD';
  const base = git('merge-base', at, 'origin/master');
  return utcDay(git('log', '-1', '--format=%ct', base || at));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--today');
  const warnOnly = process.argv.includes('--warn');
  const { branch, ref } = branchFor(process.env, () => spawnSync('git', ['branch', '--show-current'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim() ?? '');
  const today = i > 0 ? process.argv[i + 1] : todayFor({ branch, commitDay: branch.startsWith('release/') ? commitDayOf(ROOT, ref) : '' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) {
    console.error('usage: compat-until.mjs [--today YYYY-MM-DD] [--warn]');
    process.exit(2);
  }
  const { errors, warnings } = problems(markers(), today);
  if (warnings.length) console.error(`Compat paths due within ${WARN_DAYS} days (remove them before the date):\n${warnings.map((w) => `  ${w}`).join('\n')}`);
  if (warnOnly) {
    if (errors.length) console.error(`Compat paths to fix (only a warning here; CI's compat step fails on them):\n${errors.map((e) => `  ${e}`).join('\n')}`);
    process.exit(0);
  }
  if (process.env.GITHUB_ACTIONS) for (const w of warnings) console.log(annotation(w));
  for (const line of errors) console.error(line);
  if (errors.length) process.exit(1);
}
