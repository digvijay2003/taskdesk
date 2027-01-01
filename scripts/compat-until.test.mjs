// scripts/compat-until.mjs: a marker with a valid date and a reason passes until the day after its date, then fails;
// a marker within 30 days only warns (in GitHub Actions also as an annotation); a malformed, misspelt or reasonless one,
// or one whose first red day is a release day, fails, in every comment style.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotation, branchFor, commitDayOf, markers, parse, problems, todayFor, utcDay } from './compat-until.mjs';

const ok = { date: '2027-07-05', why: 'older apps' }; // a Monday

test('reads the marker in every comment style, also several on one line', () => {
  for (const line of [
    '  // COMPAT-UNTIL 2027-07-05: older apps',
    '    /// COMPAT-UNTIL 2027-07-05: older apps',
    ' * COMPAT-UNTIL 2027-07-05: older apps */',
    '# COMPAT-UNTIL 2027-07-05: older apps',
    'x = 1 // COMPAT-UNTIL 2027-07-05: older apps',
    '{/* COMPAT-UNTIL 2027-07-05: older apps */}',
  ]) assert.deepEqual(parse(line), [ok], line);
  assert.deepEqual(parse('// COMPAT-UNTIL 2027-07-05: older apps. COMPAT-UNTIL 2027-07-06: older desktop apps'), [ok, { date: '2027-07-06', why: 'older desktop apps' }]);
  assert.deepEqual(parse('// no marker here'), []);
});

test('a marker without a valid date or a reason, red first on a release day or misspelt is an error', () => {
  const error = (line) => parse(line).map((p) => p.error).join();
  assert.match(error('// COMPAT-UNTIL soon: older apps'), /YYYY-MM-DD/);
  assert.match(error('// COMPAT-UNTIL 2027-02-30: older apps'), /no date/);
  assert.match(error('// COMPAT-UNTIL 2027-07-05:'), /no reason/);
  assert.match(error('// COMPAT-UNTIL 2027-07-05 older apps'), /YYYY-MM-DD/);
  assert.match(error('// COMPAT-UNTIL2027-07-05: older apps'), /YYYY-MM-DD/, 'no space before the date');
  // The check turns red the day after: a Wednesday turns red on Thursday, a Sunday on Monday (the release days).
  assert.match(error('// COMPAT-UNTIL 2027-03-31: older apps'), /Wednesday: the check would turn red on Thursday, a release day/);
  assert.match(error('// COMPAT-UNTIL 2027-07-04: older apps'), /Sunday: the check would turn red on Monday, a release day/);
  // A Friday turns red on Saturday, a Saturday on Sunday: red over the weekend into Monday's release.
  assert.match(error('// COMPAT-UNTIL 2027-07-02: older apps'), /Friday: the check would turn red on Saturday and stay red over the weekend into Monday, a release day; pick a Monday or Tuesday/);
  assert.match(error('// COMPAT-UNTIL 2027-07-03: older apps'), /Saturday: the check would turn red on Sunday/);
  for (const day of ['2027-07-05', '2027-07-06', '2027-04-01']) assert.deepEqual(parse(`// COMPAT-UNTIL ${day}: older apps`), [{ date: day, why: 'older apps' }], `${day} (Mon, Tue, Thu) is fine`);
  for (const typo of ['// COMPAT_UNTIL 2027-07-05: older apps', '# compat-until 2027-07-05: older apps', ' * Compat Until 2027-07-05: older apps', '// COMPAT_UNTIL2027-07-05: older apps'])
    assert.match(error(typo), /misspelt: write COMPAT-UNTIL/, typo);
  // Names of runtime constants are no marker, in code or in a comment, nor is prose about one.
  for (const line of ["export const COMPAT_UNTIL = '2027-06-30'", '// until COMPAT_UNTIL; after that', '// until CLI_COMPAT_UNTIL (2027-06-30)', '// see COMPAT_UNTIL: 2027-06-30'])
    assert.deepEqual(parse(line), [], line);
});

test('fails the day after the date, warns in the 30 days before, refuses a date more than two years ahead', () => {
  const hits = ['server/a.ts:3:  // COMPAT-UNTIL 2027-07-05: older apps', 'web/b.ts:9:// COMPAT-UNTIL 2027-7-2: older servers'];
  const bad = 'web/b.ts:9: COMPAT-UNTIL needs "COMPAT-UNTIL YYYY-MM-DD: why"';
  assert.deepEqual(problems(hits, '2027-05-01'), { errors: [bad], warnings: [] });
  assert.deepEqual(problems(hits, '2027-06-05'), { errors: [bad], warnings: ['server/a.ts:3: 2027-07-05 (older apps)'] });
  assert.deepEqual(problems(hits, '2027-07-05'), { errors: [bad], warnings: ['server/a.ts:3: 2027-07-05 (older apps)'] }, 'the date itself still passes');
  const due = problems(hits, '2027-07-06').errors;
  assert.equal(due.length, 2);
  assert.match(due[0], /^server\/a\.ts:3: compat path due since 2027-07-06 \(older apps\)/);
  assert.deepEqual(problems(['x.ts:1:// COMPAT-UNTIL 2028-12-26: far'], '2026-12-28').errors, []);
  assert.match(problems(['x.ts:1:// COMPAT-UNTIL 2029-01-02: too far'], '2026-12-28').errors.join(), /more than 2 years ahead/);
});

test('a warning becomes a GitHub annotation on its line', () => {
  assert.equal(annotation('server/a.ts:3: 2027-07-05 (older apps)'), '::warning file=server/a.ts,line=3,title=Compat path due soon::Due 2027-07-05 (older apps). Remove it before the date.');
});

test('today: the UTC day, on a release branch the day it left master', () => {
  const now = new Date('2027-07-20T23:30:00Z');
  assert.equal(todayFor({ now }), '2027-07-20');
  assert.equal(todayFor({ branch: 'master', commitDay: '2027-06-01', now }), '2027-07-20');
  assert.equal(todayFor({ branch: 'release/0.6', commitDay: '2027-06-01', now }), '2027-06-01');
  assert.equal(todayFor({ branch: 'release/0.6', commitDay: '', now }), '2027-07-20', 'no commit day: the real day');
});

test('the branch: a push its own, a pull request or queue run the branch it goes into, locally the checked-out one', () => {
  const gh = (env) => branchFor({ GITHUB_ACTIONS: 'true', ...env }, () => assert.fail('no git branch in GitHub Actions'));
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'master' }), { branch: 'master', ref: 'HEAD' });
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'release/0.6' }), { branch: 'release/0.6', ref: 'HEAD' });
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF_NAME: '8484/merge', GITHUB_BASE_REF: 'master' }), { branch: 'master', ref: 'origin/master' });
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF_NAME: '8501/merge', GITHUB_BASE_REF: 'release/0.6' }), { branch: 'release/0.6', ref: 'origin/release/0.6' });
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'merge_group', GITHUB_REF_NAME: 'gh-readonly-queue/release/0.6/pr-12-0123abcd' }), { branch: 'release/0.6', ref: 'origin/release/0.6' });
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'merge_group', GITHUB_REF_NAME: 'gh-readonly-queue/master/pr-12-0123abcd' }), { branch: 'master', ref: 'origin/master' });
  assert.deepEqual(gh({ GITHUB_EVENT_NAME: 'push', GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v0.6.1' }), { branch: '', ref: 'HEAD' });
  assert.deepEqual(branchFor({}, () => 'release/0.6'), { branch: 'release/0.6', ref: 'HEAD' }, 'a local run');
  // The day it gives: a hotfix pull request into release/0.6 counts the branch's day, one into master the real one.
  const now = new Date('2027-07-20T12:00:00Z');
  const day = (env) => { const { branch } = gh(env); return todayFor({ branch, commitDay: branch.startsWith('release/') ? '2027-06-01' : '', now }); };
  assert.equal(day({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF_NAME: '8501/merge', GITHUB_BASE_REF: 'release/0.6' }), '2027-06-01');
  assert.equal(day({ GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF_NAME: '8484/merge', GITHUB_BASE_REF: 'master' }), '2027-07-20');
});

test('the commit day: UTC, where the branch left origin/master', () => {
  assert.equal(utcDay('1811804400'), '2027-05-31', '2027-06-01 01:00 in Central Europe is still May 31 in UTC');
  assert.equal(utcDay(''), '');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-until-day-'));
  try {
    const git = (date, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' } });
    const commit = (date) => git(date, 'commit', '-q', '--allow-empty', '-m', date);
    git('', 'init', '-q', '-b', 'master');
    commit('2027-06-01T23:30:00+02:00');
    git('', 'branch', 'release/0.6');
    commit('2027-07-20T10:00:00Z');
    git('', 'update-ref', 'refs/remotes/origin/master', 'master');
    git('', 'switch', '-q', 'release/0.6');
    commit('2027-07-21T10:00:00Z');
    git('', 'update-ref', 'refs/remotes/origin/release/0.6', 'release/0.6');
    git('', 'switch', '-q', '--detach', 'master');
    assert.equal(commitDayOf(dir, 'origin/release/0.6'), '2027-06-01', 'the fork, in UTC (the commit says June 2 in its own zone)');
    assert.equal(commitDayOf(dir, 'origin/release/9.9'), '2027-07-20', 'no such branch: HEAD');
    git('', 'update-ref', '-d', 'refs/remotes/origin/master');
    assert.equal(commitDayOf(dir, 'release/0.6'), '2027-07-21', 'no origin/master: the newest commit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('--warn (pnpm typecheck) never fails on a passed date; without it the check fails', () => {
  const script = fileURLToPath(new URL('./compat-until.mjs', import.meta.url));
  const env = { ...process.env, GITHUB_ACTIONS: '' };
  const warn = spawnSync(process.execPath, [script, '--today', '2099-01-01', '--warn'], { encoding: 'utf8', env });
  assert.equal(warn.status, 0, warn.stderr);
  assert.match(warn.stderr, /only a warning here/);
  const strict = spawnSync(process.execPath, [script, '--today', '2099-01-01'], { encoding: 'utf8', env });
  assert.equal(strict.status, 1);
  assert.match(strict.stderr, /compat path due since/);
});

test('markers: every tracked file but Markdown, the generated bundles and the check itself; misspellings too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compat-until-'));
  try {
    const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    git('init', '-q');
    const put = (file, text) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), text);
    };
    put('server/a.ts', 'const x = 1;\n// COMPAT-UNTIL 2027-07-05: older apps\n');
    put('deploy/b.sh', '# compat_until 2027-07-05: older servers\n');
    put('docs/rule.md', '// COMPAT-UNTIL 2020-01-06: only described here\n');
    put('ios/Dreamshift/phonesetup.bundle.js', '// COMPAT-UNTIL 2020-01-06: a generated copy\n');
    put('scripts/compat-until.mjs', '// COMPAT-UNTIL 2020-01-06: the check itself\n');
    put('scripts/compat-until.test.mjs', '// COMPAT-UNTIL 2020-01-06: its test\n');
    put('web/c.ts', 'no marker\n');
    git('add', '.');
    put('web/untracked.ts', '// COMPAT-UNTIL 2020-01-06: not tracked\n');
    assert.deepEqual(markers(dir).sort(), ['deploy/b.sh:1:# compat_until 2027-07-05: older servers', 'server/a.ts:2:// COMPAT-UNTIL 2027-07-05: older apps']);
    assert.deepEqual(problems(markers(dir), '2027-01-04').errors, ['deploy/b.sh:1: COMPAT-UNTIL "compat_until" is misspelt: write COMPAT-UNTIL']);
    fs.rmSync(path.join(dir, 'server'), { recursive: true });
    git('rm', '-q', '--cached', 'server/a.ts', 'deploy/b.sh');
    assert.deepEqual(markers(dir), [], 'no marker: an empty list, not a failure');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
