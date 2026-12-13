// The To-dos page's filter (web/issues.ts): Mine · All · Agents, the columns each shows, the quick add under Mine and
// the sidebar's count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanWho, lanesFor, myOpenCount, nextWho, quickAddHow, shownFor, WHO } from './issues.ts';

const items = [
  { status: 'todo', assignee: 'me' },
  { status: 'progress', assignee: 'agent' },
  { status: 'backlog', assignee: null },
  { status: 'done', assignee: 'me' },
  { status: 'canceled', assignee: 'me' },
  { status: 'todo', assignee: 'bob' },
];

test('Mine is the default; a saved filter reads back; the old "only mine" switch maps over', () => {
  assert.equal(cleanWho(null), 'mine');
  assert.equal(cleanWho('junk'), 'mine');
  assert.equal(cleanWho('all'), 'all');
  assert.equal(cleanWho('agents'), 'agents');
  assert.equal(cleanWho(null, '1'), 'mine');
  assert.equal(cleanWho(null, '0'), 'all', 'the old switch off was everything');
  assert.deepEqual(WHO.map((w) => w.id), ['mine', 'all', 'agents']);
  assert.deepEqual([nextWho('mine'), nextWho('all'), nextWho('agents')], ['all', 'agents', 'mine']);
});

test('what each filter shows', () => {
  const ids = (who: Parameters<typeof shownFor>[1]) => items.filter((i) => shownFor(i, who, 'me')).map((i) => `${i.status}:${i.assignee}`);
  assert.deepEqual(ids('mine'), ['todo:me', 'done:me', 'canceled:me']);
  assert.deepEqual(ids('agents'), ['progress:agent']);
  assert.equal(ids('all').length, items.length);
});

test('the board columns per filter; the quick add under Mine goes to me', () => {
  assert.deepEqual(lanesFor('mine'), ['people', 'done']);
  assert.deepEqual(lanesFor('agents'), ['agents', 'done']);
  assert.deepEqual(lanesFor('all'), ['backlog', 'people', 'agents', 'done']);
  assert.equal(quickAddHow('mine', 'backlog'), 'me');
  assert.equal(quickAddHow('all', 'backlog'), 'backlog');
  assert.equal(quickAddHow('mine', 'agent'), 'agent');
});

test('the sidebar count: my open ones only', () => {
  assert.equal(myOpenCount(items, 'me'), 1);
  assert.equal(myOpenCount(items, 'bob'), 1);
  assert.equal(myOpenCount([], 'me'), 0);
});

import { addFieldsFor, cleanGroupBy, cleanHidden, cleanOrderDir, cleanOrderField, displayChanged, dropFields, groupingsFor, groupIssues, hasDirection, nextGroupBy, NO_LABEL, orderSorter, recentEnough, uniqueOrder, doneWindowOf, doneWindowMs, RECENT_DONE_MS } from './issues.ts';

// Display (Linear's): one Ordering key with a direction, fixed tie-breakers inside it.
const rows = [
  { n: 'a', priority: 2, order: 2, at: 10, updatedAt: 50, due: '2026-12-20', text: 'banana', status: 'todo' as const, labels: ['bug', 'ios'], assignee: 'me', group: 'g1' },
  { n: 'b', priority: 2, order: 3, at: 30, updatedAt: 20, due: '2026-12-12', text: 'Apple', status: 'progress' as const, labels: ['Bug'], assignee: 'agent', group: 'g1' },
  { n: 'c', priority: 0, order: 1, at: 20, updatedAt: 40, text: 'cherry', status: 'backlog' as const, labels: [], assignee: null, group: undefined },
  { n: 'd', priority: 1, order: 0, at: 40, updatedAt: 10, text: 'date', status: 'review' as const, labels: ['design'], assignee: 'me', group: 'g2' },
  { n: 'e', priority: 2, order: 4, at: 5, updatedAt: 60, text: 'elder', status: 'todo' as const, labels: [], assignee: 'bob', group: 'g2' },
];
const sortBy = (o: Parameters<typeof orderSorter>[0], dir: 'asc' | 'desc' = 'asc') => [...rows].sort(orderSorter(o, dir)).map((x) => x.n).join('');

test('Ordering: priority, then due date, then last updated; the direction flips only the first key', () => {
  assert.equal(sortBy('priority'), 'dbaec', 'urgent first; same priority: soonest due, no date after; then newest update');
  assert.equal(sortBy('priority', 'desc'), 'baedc', 'low first, no priority still last; the tie-breakers keep their order');
  assert.equal(sortBy('due'), 'badec', 'soonest first, no date last, then priority');
  assert.equal(sortBy('due', 'desc'), 'abdec', 'latest first, no date still last');
  assert.equal(sortBy('updated'), 'eacbd');
  assert.equal(sortBy('created'), 'dbcae');
  assert.equal(sortBy('status'), 'bdaec', 'doing, to check, then to do by priority and due');
  assert.equal(sortBy('title'), 'bacde', 'A to Z, case does not matter');
  assert.equal(sortBy('manual'), 'dcabe');
  assert.equal(sortBy('manual', 'desc'), 'dcabe', 'Manual has no direction');
  assert.ok(!hasDirection('manual') && hasDirection('due'));
  assert.equal(cleanOrderField(null), 'priority');
  assert.equal(cleanOrderField('due'), 'due', 'the old Order menu value carries over');
  assert.equal(cleanOrderDir('x'), 'asc');
});

const ctx = { me: 'me', people: ['me', 'bob'], groups: ['g1', 'g2'], labels: ['bug', 'design', 'ios', 'backend'] };
const keyed = (g: { key: string; items: { n: string }[] }[]) => g.map((x) => `${x.key === NO_LABEL ? '-' : x.key}:${x.items.map((i) => i.n).join('')}`);

test('Grouping: by label one row per label (No label last), by who, priority, group; the board keeps empty status columns', () => {
  const cmp = orderSorter<(typeof rows)[number]>('priority');
  assert.deepEqual(keyed(groupIssues(rows, 'label', ctx, cmp)), ['bug:ba', 'design:d', 'ios:a', '-:ec'], 'Bug and bug are one');
  assert.deepEqual(keyed(groupIssues(rows, 'label', ctx, cmp, true)), ['backend:', 'bug:ba', 'design:d', 'ios:a', '-:ec']);
  assert.deepEqual(keyed(groupIssues(rows, 'who', ctx, cmp)), ['agent:b', 'me:da', 'bob:e', ':c']);
  assert.deepEqual(keyed(groupIssues(rows, 'priority', ctx, cmp)), ['1:d', '2:bae', '0:c']);
  assert.deepEqual(keyed(groupIssues(rows, 'group', ctx, cmp)), ['g1:ba', 'g2:de', ':c']);
  assert.deepEqual(keyed(groupIssues(rows, 'status', ctx, cmp)), ['progress:b', 'review:d', 'todo:ae', 'backlog:c']);
  assert.equal(groupIssues(rows, 'status', ctx, cmp, true).length, 6, 'every status with empty groups');
  assert.deepEqual(keyed(groupIssues([], 'none', ctx, cmp)), ['all:'], 'no grouping: always the one list');
  assert.deepEqual(uniqueOrder(['a', 'b', 'a', 'c']), ['a', 'b', 'c'], 'J/K visit a row once');
});

test('Grouping per layout, the drop into a board column, recent done ones, properties, the defaults', () => {
  assert.equal(cleanGroupBy('junk'), 'status', 'the list: by status');
  assert.equal(cleanGroupBy('junk', 'board'), 'who', 'the board: its lanes');
  assert.equal(cleanGroupBy('none', 'board'), 'who', 'the board has no "No grouping"');
  assert.ok(!groupingsFor('board').some((g) => g.id === 'none') && groupingsFor('list').some((g) => g.id === 'none'));
  assert.equal(nextGroupBy('none'), 'status');
  assert.equal(nextGroupBy('group', 'board'), 'status', 'the board skips "No grouping"');
  const a = rows[0];
  assert.deepEqual(dropFields(a, 'status', 'todo', 'review'), { status: 'review' });
  assert.deepEqual(dropFields(a, 'priority', '2', '1'), { priority: 1 });
  assert.deepEqual(dropFields(a, 'group', 'g1', ''), { group: null });
  assert.deepEqual(dropFields(a, 'label', 'bug', 'design'), { labels: ['ios', 'design'] }, 'swaps the label it came from');
  assert.deepEqual(dropFields(a, 'label', 'bug', 'ios'), { labels: ['ios'] }, 'no label twice');
  assert.deepEqual(dropFields(a, 'label', 'bug', NO_LABEL), { labels: [] });
  assert.equal(dropFields(a, 'status', 'todo', 'todo'), null);
  const now = 100 * 86_400_000;
  const done = (days: number) => ({ status: 'done', doneAt: now - days * 86_400_000, updatedAt: 0 });
  assert.ok(recentEnough(done(3), now) && !recentEnough(done(20), now));
  assert.ok(recentEnough({ status: 'todo', updatedAt: 0 }, now), 'open ones always show');
  // The Done window (Display › Done, #1465): a day, 7 days, 14 days (default) or all.
  assert.equal(doneWindowOf('1d'), '1d');
  assert.equal(doneWindowOf('nope'), '14d');
  assert.equal(doneWindowOf(undefined), '14d');
  assert.ok(recentEnough(done(0.5), now, doneWindowMs('1d')) && !recentEnough(done(2), now, doneWindowMs('1d')));
  assert.ok(recentEnough(done(6), now, doneWindowMs('7d')) && !recentEnough(done(8), now, doneWindowMs('7d')));
  assert.equal(doneWindowMs('14d'), RECENT_DONE_MS);
  assert.ok(recentEnough(done(99), now, doneWindowMs('all')), 'all keeps every done one');
  assert.ok(recentEnough({ status: 'todo', updatedAt: 0 }, now, doneWindowMs('1d')), 'open ones show with any window');
  assert.deepEqual(cleanHidden('labels,nope,due'), ['labels', 'due']);
  const def = { order: 'priority' as const, dir: 'asc' as const, listBy: 'status' as const, boardBy: 'who' as const, hidden: [] };
  assert.ok(!displayChanged(def));
  assert.ok(displayChanged({ ...def, boardBy: 'label' }));
  assert.deepEqual(addFieldsFor({ kind: 'label', label: 'bug' }, 'me'), { status: 'todo', assignee: 'me', labels: ['bug'] });
  assert.deepEqual(addFieldsFor({ kind: 'label', label: NO_LABEL }, 'me'), { status: 'todo', assignee: 'me' });
  assert.deepEqual(addFieldsFor({ kind: 'fields', fields: { group: 'g1' } }, 'me'), { status: 'todo', assignee: 'me', group: 'g1' });
});

test('done ones go last in a group, last done first', async () => {
  const { doneLast, orderSorter: os } = await import('./issues.ts');
  const xs = [
    { n: 'x', status: 'done', doneAt: 5, priority: 1, at: 1, updatedAt: 1, text: 'x' },
    { n: 'y', status: 'todo', priority: 4, at: 1, updatedAt: 1, text: 'y' },
    { n: 'z', status: 'canceled', doneAt: 9, priority: 1, at: 1, updatedAt: 1, text: 'z' },
  ];
  assert.equal([...xs].sort(doneLast(os('priority'))).map((x) => x.n).join(''), 'yzx');
});

test('the shared Display cases (web/issues.cases.json, also run by the phone apps)', async () => {
  const { readFileSync } = await import('node:fs');
  type Row = Parameters<ReturnType<typeof orderSorter>>[0] & Parameters<typeof groupIssues>[0][number] & { n: string };
  const c = JSON.parse(readFileSync(new URL('./issues.cases.json', import.meta.url), 'utf8')) as {
    rows: Row[]; ordering: { order: Parameters<typeof orderSorter>[0]; dir: 'asc' | 'desc'; expect: string }[]; groupingOrder: Parameters<typeof orderSorter>[0];
    grouping: { by: Parameters<typeof groupIssues>[1]; empty?: boolean; expect: string[] }[]; ctx: Parameters<typeof groupIssues>[2];
    defaults: { list: string; board: string; boardHasNone: boolean }; recent: { now: number; cases: { status: string; doneAgoDays: number; shown: boolean }[] };
  };
  for (const o of c.ordering) assert.equal([...c.rows].sort(orderSorter<Row>(o.order, o.dir)).map((x) => x.n).join(''), o.expect, `${o.order} ${o.dir}`);
  const cmp = orderSorter<Row>(c.groupingOrder);
  for (const g of c.grouping) assert.deepEqual(keyed(groupIssues(c.rows, g.by, c.ctx, cmp, !!g.empty)), g.expect, g.by);
  assert.equal(cleanGroupBy(null, 'list'), c.defaults.list);
  assert.equal(cleanGroupBy(null, 'board'), c.defaults.board);
  assert.equal(groupingsFor('board').some((x) => x.id === 'none'), c.defaults.boardHasNone);
  for (const r of c.recent.cases) assert.equal(recentEnough({ status: r.status, doneAt: c.recent.now - r.doneAgoDays * 86_400_000, updatedAt: 0 }, c.recent.now), r.shown, JSON.stringify(r));
});
