import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ago, enginesFound, folderName, picksOf, recentKeys, rowsOf } from './sessionpick.ts';
import type { SessionSource } from './api.ts';

const now = Date.parse('2026-12-12T12:00:00Z');
const sources: SessionSource[] = [
  { id: 'here', name: 'This server', computer: false, sessions: [{ engine: 'codex', id: 'c1', cwd: '/home/a/app', title: 'Fix login', at: now - 3600_000 }] },
  { id: 'mac1', name: 'MacBook', computer: true, sessions: [{ engine: 'claude', id: 's1', cwd: '/Users/a/web/', title: 'Landing page', at: now - 60_000 }, { engine: 'antigravity', id: 'g1', cwd: null, title: 'Old', at: now - 10 * 864e5 }] },
];

test('rows are newest first and keyed per source', () => {
  const rows = rowsOf(sources);
  assert.deepEqual(rows.map((r) => r.key), ['mac1/s1', 'here/c1', 'mac1/g1']);
  assert.equal(rows[0].fromName, 'MacBook');
});

test('recent ticks the last three days only', () => {
  const rows = rowsOf(sources);
  assert.deepEqual([...recentKeys(rows, now)], ['mac1/s1', 'here/c1']);
  assert.deepEqual(picksOf(rows, recentKeys(rows, now)), [{ from: 'mac1', engine: 'claude', id: 's1' }, { from: 'here', engine: 'codex', id: 'c1' }]);
});

test('words', () => {
  assert.equal(ago(now - 30_000, now), 'just now');
  assert.equal(ago(now - 3 * 3600_000, now), '3 h ago');
  assert.equal(ago(now - 864e5, now), 'yesterday');
  assert.equal(folderName('/Users/a/web/'), 'web');
  assert.equal(folderName(null), '');
  assert.equal(enginesFound(rowsOf(sources)), 'Claude Code, Codex and Antigravity');
});

test('day groups', async () => {
  const { dayGroup, grouped } = await import('./sessionpick.ts');
  const noon = new Date(2026, 11, 12, 12).getTime();
  assert.equal(dayGroup(noon - 3600_000, noon), 'Today');
  const early = new Date(2026, 11, 12, 2).getTime();
  assert.equal(ago(early - 29 * 3600_000, early), '2 days ago');
  assert.equal(dayGroup(early - 29 * 3600_000, early), 'This week');
  assert.equal(dayGroup(noon - 864e5, noon), 'Yesterday');
  assert.equal(dayGroup(noon - 4 * 864e5, noon), 'This week');
  assert.equal(dayGroup(noon - 20 * 864e5, noon), 'This month');
  assert.equal(dayGroup(noon - 60 * 864e5, noon), 'Older');
  const g = grouped(rowsOf(sources), now);
  assert.deepEqual(g.map((x) => [x.label, x.rows.length]), [['Today', 2], ['This month', 1]]);
});

test('rows and the engine list follow the UI language', async () => {
  const { setLang } = await import('./i18n.ts');
  const early = new Date(2026, 11, 12, 2).getTime();
  setLang('de');
  try {
    assert.equal(ago(now - 30_000, now), 'gerade eben');
    assert.equal(ago(now - 5 * 60_000, now), 'vor 5 Min.');
    assert.equal(ago(now - 3 * 3600_000, now), 'vor 3 h');
    assert.equal(ago(now - 864e5, now), 'gestern');
    assert.equal(ago(early - 29 * 3600_000, early), 'vor 2 Tagen');
    assert.equal(ago(now - 20 * 864e5, now), new Date(now - 20 * 864e5).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }));
    assert.equal(enginesFound(rowsOf(sources)), 'Claude Code, Codex und Antigravity');
  } finally {
    setLang('en');
  }
});
