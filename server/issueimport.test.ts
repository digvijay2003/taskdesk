// The imports (server/issueimport.ts): Linear reads every page and ends by itself, a run again follows what was
// closed there; GitHub's and CSV files' rows map to ours; a CSV export of the common tools is read right.
import { after, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-issueimport-'));
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.LINEAR_API_KEY = 'lin_test';
fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { importLinear, fromGithub, priorityFromLabels, parseCsv, fromCsv, csvDate, csvStatus, csvPriority, importCsv, previewCsv, keyFrom } = await import('./issueimport.ts');
const issues = await import('./issues.ts');

const node = (n: number) => ({
  id: `lin-${n}`,
  identifier: `TST-${n}`,
  title: `Issue ${n}`,
  priority: 2,
  url: `https://linear.app/acme/issue/TST-${n}`,
  createdAt: '2026-03-01T00:00:00.000Z',
  state: { name: 'Todo', type: 'unstarted' },
  team: { key: 'TST', name: 'Test team' },
  labels: { nodes: [] },
});

test('every open issue comes over, also past the first 30 pages; a list that stops moving on ends with an error', async () => {
  let pages = 45;
  let next = (page: number) => String(page + 1);
  let asked = 0;
  mock.method(globalThis, 'fetch', async (_url: string, init: { body: string }) => {
    if (++asked > 100) throw new Error('the import asks again and again');
    const page = Number((JSON.parse(init.body) as { variables: { after: string | null } }).variables.after ?? 1);
    return Response.json({ data: { issues: { nodes: [node(page)], pageInfo: { hasNextPage: page < pages, endCursor: next(page) } } } });
  });
  assert.equal((await importLinear(null, 'lin_test')).added, 45);
  assert.deepEqual(await importLinear(null, 'lin_test'), { added: 0, updated: 0, skipped: 45, groups: [] });
  asked = 0;
  pages = 1000;
  next = () => '2';
  await assert.rejects(importLinear(null, 'lin_test'), /stopped sending the list/);
});

test('Linear again: an issue closed there is asked by id and closed here; a change made here stays', async () => {
  mock.restoreAll();
  const one = (n: number, type = 'unstarted', name = 'Todo') => ({ ...node(n), id: `x-${n}`, identifier: `SYN-${n}`, team: { key: 'SYN', name: 'Sync team' }, state: { name, type } });
  let open = [one(1), one(2), one(3)];
  const closedThere = [one(1, 'completed', 'Done')];
  let byId = 0;
  mock.method(globalThis, 'fetch', async (_url: string, init: { body: string }) => {
    const b = JSON.parse(init.body) as { query: string; variables: { ids?: string[] } };
    if (b.variables.ids) {
      byId++;
      return Response.json({ data: { issues: { nodes: closedThere.filter((x) => b.variables.ids!.includes(x.id)) } } });
    }
    return Response.json({ data: { issues: { nodes: open, pageInfo: { hasNextPage: false, endCursor: null } } } });
  });
  assert.equal((await importLinear(null, 'k', ['SYN'])).added, 3);
  // Here someone starts SYN-2; there SYN-1 is done and SYN-3 moves to In Progress.
  issues.updateIssue({ person: null, agent: false }, 'SYN-2', { status: 'progress' });
  open = [one(2), one(3, 'started', 'In Progress')];
  byId = 0;
  const r = await importLinear(null, 'k', ['SYN']);
  assert.deepEqual([r.added, r.updated], [0, 2]);
  assert.equal(byId, 1, 'the ones no longer open there are asked by id, in one batch');
  assert.equal(issues.findIssue(null, 'SYN-1')!.status, 'done');
  assert.equal(issues.findIssue(null, 'SYN-2')!.status, 'progress', 'not changed there: our change stays');
  assert.equal(issues.findIssue(null, 'SYN-3')!.status, 'progress');
  mock.restoreAll();
});

test('a run again follows only what changed there (followsOutside)', () => {
  assert.equal(issues.followsOutside('todo', 'done', 'todo'), true);
  assert.equal(issues.followsOutside('todo', 'todo', 'progress'), false, 'unchanged there: ours stays');
  assert.equal(issues.followsOutside(undefined, 'done', 'todo'), true, 'imported before the state was kept: a close counts');
  assert.equal(issues.followsOutside(undefined, 'progress', 'todo'), false);
  assert.equal(issues.followsOutside('todo', 'done', 'done'), false);
});

test('GitHub issues: status, priority from labels, colors, the number kept, people by login', () => {
  assert.deepEqual(['P1', 'priority: urgent', 'Low', 'bug'].map((l) => priorityFromLabels([l])), [2, 1, 4, 0]);
  const g = (o: object = {}) => ({ number: 42, title: 'Crash on start', body: 'Steps', state: 'open' as const, labels: [{ name: 'bug', color: 'd73a4a' }, { name: 'P0' }], assignees: ['octo'], url: 'https://github.com/acme/rocket/issues/42', created: '2026-12-01T10:00:00Z', ...o });
  const x = fromGithub('acme/rocket', g(), (l) => (l === 'octo' ? 'me' : null));
  assert.deepEqual([x.ext.github, x.num, x.status, x.priority, x.assignee, x.group.name, x.group.key, x.labelColors], ['acme/rocket#42', 42, 'todo', 1, 'me', 'rocket', 'ROC', { bug: 'd73a4a' }]);
  assert.equal(fromGithub('acme/rocket', g({ assignees: [] }), () => null).status, 'backlog');
  assert.equal(fromGithub('acme/rocket', g({ state: 'closed', reason: 'not_planned' }), () => null).status, 'canceled');
  assert.equal(fromGithub('acme/rocket', g({ state: 'closed', reason: 'completed' }), () => null).status, 'done');
  const r = issues.importIssues(null, [x]);
  assert.equal(r.added, 1);
  const got = issues.listIssues(null).issues.find((i) => i.ext?.github === 'acme/rocket#42')!;
  assert.equal(got.key, 'ROC-42');
  assert.equal(issues.listIssues(null).labels.find((l) => l.name === 'bug')!.color, '#d73a4a', 'the label keeps its color');
  assert.equal(keyFrom('42'), 'IMP');
});

test('CSV: separators, quotes, the columns of Jira, Asana and Trello, dates and words', () => {
  assert.deepEqual(parseCsv('a;b\n"x;1";"say ""hi"""\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n1,"two\nlines"\r\n\r\n'), [['a', 'b'], ['1', 'two\nlines']]);
  assert.deepEqual(['2026-12-16', '16/Dec/26 10:00 AM', '12/16/2026', '16.12.2026', 'Dec 16, 2026', 'soon'].map(csvDate), ['2026-12-16', '2026-12-16', '2026-12-16', '2026-12-16', '2026-12-16', null]);
  assert.deepEqual(['Done', 'In Progress', "Won't Do", 'Code Review', 'Backlog', 'Selected for Development', ''].map(csvStatus), ['done', 'progress', 'canceled', 'review', 'backlog', 'todo', 'todo']);
  assert.deepEqual(['Highest', 'High', 'Medium', 'Low', '2', ''].map(csvPriority), [1, 2, 3, 4, 2, 0]);
  // Jira: Summary, Issue key, a Labels column twice, its date form; the project key becomes the group's.
  const jira = fromCsv(parseCsv('Summary,Issue key,Issue Type,Status,Priority,Assignee,Labels,Labels,Due date,Description,Project name\nFix login,ABC-12,Bug,In Progress,High,someone,auth,web,20/Dec/26 12:00 PM,It breaks,Alpha\nOld one,ABC-3,Task,Done,Low,,,,,,Alpha\n'), 'jira.csv');
  assert.deepEqual(jira.columns.labels, 'Issue Type, Labels');
  const a = jira.items[0];
  assert.deepEqual([a.key, a.num, a.status, a.priority, a.labels, a.due, a.notes, a.group.name, a.group.key, a.assignee], ['ABC-12', 12, 'progress', 2, ['Bug', 'auth', 'web'], '2026-12-20', 'It breaks', 'Alpha', 'ABC', 'me']);
  assert.equal(jira.items[1].status, 'done');
  // Asana: Name, Completed At, Section/Column, Tags, Projects.
  const asana = fromCsv(parseCsv('Task ID,Created At,Completed At,Name,Section/Column,Assignee,Due Date,Tags,Notes,Projects\n1201,2026-11-02,,Write the brief,Doing,,2026-12-18,writing,,Launch\n1202,2026-11-02,2026-11-20,Old task,Done,,,,,Launch\n'), 'asana.csv');
  assert.deepEqual([asana.items[0].status, asana.items[0].group.name, asana.items[0].labels, asana.items[1].status], ['progress', 'Launch', ['writing'], 'done']);
  // Trello: Card Name, List Name, Closed; no project column: the file's name is the group.
  const trello = fromCsv(parseCsv('Card ID,Card Name,Card Description,Labels,List Name,Closed,Due Date\nc1,Plan the trip,,travel,To Do,false,\n'), 'my-board.csv');
  assert.deepEqual([trello.items[0].status, trello.items[0].group.name], ['backlog', 'my board']);
  assert.equal(fromCsv(parseCsv('foo,bar\n1,2\n'), 'x.csv').items.length, 0, 'no title column: nothing');
});

test('CSV import: closed rows are not added, the same file again adds nothing, a newer export closes the done ones', () => {
  const v1 = 'Title,ID,Status\nShip it,R-1,Todo\nTest it,R-2,In Progress\nGone,R-3,Done\n';
  const p = previewCsv(v1, 'Release.csv');
  assert.deepEqual([p.rows, p.open, p.groups], [3, 2, ['Release']]);
  assert.deepEqual(importCsv(null, v1, 'Release.csv'), { added: 2, updated: 0, skipped: 1, groups: ['Release'] });
  assert.deepEqual(importCsv(null, v1, 'Release.csv'), { added: 0, updated: 0, skipped: 3, groups: [] });
  const r = importCsv(null, v1.replace('Test it,R-2,In Progress', 'Test it,R-2,Done'), 'Release.csv');
  assert.equal(r.updated, 1);
  assert.equal(issues.listIssues(null).issues.find((i) => i.text === 'Test it')!.status, 'done');
  assert.throws(() => importCsv(null, 'a,b\n1,2\n', 'x.csv'), /title column/);
});
