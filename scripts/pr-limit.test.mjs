import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { overLimit, counts, limitDue, EVERY_MS } from './merge-queue/pr-limit.mjs';

const pr = (number, login, day, over = {}) => ({
  number, createdAt: `2026-12-${String(day).padStart(2, '0')}T10:00:00Z`, isCrossRepository: true,
  authorAssociation: 'CONTRIBUTOR', author: { login, bot: false }, ...over,
});

test('an outside person keeps their two oldest open pull requests, every newer one is over the limit', () => {
  const prs = [pr(30, 'ann', 3), pr(10, 'ann', 1), pr(20, 'ann', 2), pr(40, 'ann', 4), pr(11, 'bob', 1), pr(12, 'bob', 2)];
  assert.deepEqual(overLimit(prs), [{ number: 30, login: 'ann', open: 4 }, { number: 40, login: 'ann', open: 4 }]);
});

test('team, collaborators, bots and same-repository branches never count', () => {
  assert.equal(counts(pr(1, 'jholterh', 1)), false);
  assert.equal(counts(pr(1, 'x', 1, { authorAssociation: 'MEMBER' })), false);
  assert.equal(counts(pr(1, 'x', 1, { authorAssociation: 'COLLABORATOR' })), false);
  assert.equal(counts(pr(1, 'dependabot[bot]', 1)), false);
  assert.equal(counts(pr(1, 'x', 1, { author: { login: 'x', bot: true } })), false);
  assert.equal(counts(pr(1, 'x', 1, { isCrossRepository: false })), false);
  assert.equal(counts(pr(1, 'x', 1, { author: null })), false);
  assert.equal(counts(pr(1, 'x', 1)), true);
});

test('an approved or queued pull request is kept first and never closed, also above the limit', () => {
  const prs = [pr(10, 'ann', 1), pr(20, 'ann', 2), pr(30, 'ann', 3, { reviewDecision: 'APPROVED' }),
    pr(40, 'ann', 4, { labels: ['queue'] }), pr(50, 'ann', 5, { labels: ['queue:hotfix'] })];
  assert.deepEqual(overLimit(prs).map((o) => o.number), [10, 20]);
  assert.deepEqual(overLimit([pr(10, 'bob', 1), pr(20, 'bob', 2), pr(30, 'bob', 3, { labels: ['queue'] })]).map((o) => o.number), [20]);
});

test('the bot loop runs the limit every 10 minutes: first pass, after the interval, after the clock went back', () => {
  const t = Date.parse('2026-12-28T12:00:00Z');
  assert.equal(EVERY_MS, 10 * 60e3);
  assert.equal(limitDue(undefined, t), true);
  assert.equal(limitDue(t, t + 30e3), false);
  assert.equal(limitDue(t, t + EVERY_MS - 1), false);
  assert.equal(limitDue(t, t + EVERY_MS), true);
  assert.equal(limitDue(t, t - 60e3), true);
});

test('the bot installs the limit next to itself and runs it from its loop', () => {
  const dir = new URL('./merge-queue/', import.meta.url);
  assert.match(readFileSync(new URL('setup.sh', dir), 'utf8'), /install [^\n]*"\$here\/pr-limit\.mjs" "\$dest\/pr-limit\.mjs"/);
  const bot = readFileSync(new URL('merge-queue.mjs', dir), 'utf8');
  assert.match(bot, /from '\.\/pr-limit\.mjs'/);
  assert.match(bot, /if \(cmd === 'run'\) prLimit\(state\)/);
  assert.doesNotMatch(readFileSync(new URL('../.github/workflows/pr-limit.yml', import.meta.url), 'utf8'), /^\s*schedule:/m, 'the workflow is the by-hand fallback');
});
