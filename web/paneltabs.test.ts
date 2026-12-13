import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CLOSED, activeTab, hidePanel, keepOnly, closeTab, filePath, fileTab, isNarrow, openTab, panelMode, readAll, restore, setOne, showPanel, toggleTab, visibleTabs, writeAll, type PanelTabs, type TabId } from './paneltabs.ts';

const all = () => true;

test('open: a new tab goes to the end and shows; an open one only gets focus (no duplicate)', () => {
  let s = openTab(CLOSED, 'preview');
  s = openTab(s, 'changes');
  assert.deepEqual(s, { tabs: ['preview', 'changes'], active: 'changes', open: true });
  s = openTab(s, 'preview');
  assert.deepEqual(s.tabs, ['preview', 'changes']);
  assert.equal(s.active, 'preview');
  s = openTab(s, fileTab('a/b.md'));
  assert.deepEqual(s.tabs, ['preview', 'changes', 'file:a/b.md']);
  assert.equal(filePath(s.active!), 'a/b.md');
  assert.equal(filePath('changes'), null);
});

test('close: the right neighbour shows, else the left one; the last tab closes the panel', () => {
  const s: PanelTabs = { tabs: ['preview', 'changes', 'details'], active: 'changes', open: true };
  assert.equal(closeTab(s, 'changes').active, 'details');
  assert.equal(closeTab({ ...s, active: 'details' }, 'details').active, 'changes');
  // Closing another tab keeps the one on screen.
  assert.equal(closeTab(s, 'preview').active, 'changes');
  assert.deepEqual(closeTab(s, 'terminal'), s);
  const one = openTab(CLOSED, 'files');
  assert.deepEqual(closeTab(one, 'files'), { tabs: [], active: null, open: false });
});

test('toggle: a key closes its tab only when that tab is on screen, else opens or focuses it', () => {
  const s: PanelTabs = { tabs: ['preview', 'details'], active: 'details', open: true };
  assert.equal(toggleTab(s, 'preview', 'details').active, 'preview');
  assert.deepEqual(toggleTab(s, 'details', 'details').tabs, ['preview']);
  assert.equal(toggleTab(s, 'terminal', 'details').active, 'terminal');
});

test('visible tabs: only tools that are there; the docked browser is added at the end once', () => {
  const s: PanelTabs = { tabs: ['preview', 'browser', 'terminal'], active: 'terminal', open: true };
  const noTerm = (id: TabId) => id !== 'terminal';
  assert.deepEqual(visibleTabs(s, noTerm, ['browser']), ['preview', 'browser']);
  assert.deepEqual(visibleTabs({ ...s, tabs: ['preview'] }, all, ['browser']), ['preview', 'browser']);
  assert.deepEqual(visibleTabs({ ...s, tabs: ['preview'] }, (id) => id !== 'browser', ['browser']), ['preview']);
});

test('active tab: the kept one when it shows, else the newest that shows', () => {
  const s: PanelTabs = { tabs: ['preview', 'changes'], active: 'terminal', open: true };
  assert.equal(activeTab(s, ['preview', 'changes']), 'changes');
  assert.equal(activeTab({ ...s, active: 'preview' }, ['preview', 'changes']), 'preview');
  assert.equal(activeTab(s, []), null);
});

test('panel mode: tabs, the launcher alone, or no column', () => {
  assert.equal(panelMode(CLOSED, []), null);
  assert.equal(panelMode(showPanel(CLOSED), []), 'empty');
  assert.equal(panelMode(openTab(CLOSED, 'preview'), ['preview']), 'tabs');
  // A task whose only tab is gone for now (the browser closed): no column, no launcher.
  assert.equal(panelMode(openTab(CLOSED, 'browser'), []), null);
  // The docked browser shows on a task without a panel of its own.
  assert.equal(panelMode(CLOSED, ['browser']), 'tabs');
  // Hidden by the person: no column until the next open, which brings the tabs back.
  const hidden = hidePanel(openTab(CLOSED, 'preview'));
  assert.equal(panelMode(hidden, ['preview', 'browser']), null);
  assert.deepEqual(showPanel(hidden), openTab(CLOSED, 'preview'));
  assert.equal(panelMode(openTab(hidden, 'files'), ['preview', 'files']), 'tabs');
});

test('narrow tools take the details width', () => {
  assert.equal(isNarrow('details'), true);
  assert.equal(isNarrow('jobs'), true);
  assert.equal(isNarrow('preview'), false);
  assert.equal(isNarrow(null), false);
});

test('restore: the preview and the side pane as they were open, details from the person’s pick', () => {
  assert.deepEqual(restore({}), CLOSED);
  assert.deepEqual(restore({ preview: true }), { tabs: ['preview'], active: 'preview', open: true });
  const pane = { tabs: [{ kind: 'changes' as const }, { kind: 'file' as const, path: 'src/a.ts' }, { kind: 'files' as const }], active: 1 };
  assert.deepEqual(restore({ pane, details: true }), { tabs: ['changes', 'file:src/a.ts', 'files', 'details'], active: 'file:src/a.ts', open: true });
  assert.deepEqual(restore({ preview: true, pane, details: true }).active, 'preview');
  assert.deepEqual(restore({ details: true }), { tabs: ['details'], active: 'details', open: true });
});

test('storage: broken data is dropped, duplicates and unknown tabs go, the newest tasks stay', () => {
  assert.deepEqual(readAll(null), {});
  assert.deepEqual(readAll('not json'), {});
  assert.deepEqual(readAll('[1]'), {});
  const got = readAll(JSON.stringify({ a: { tabs: ['preview', 'preview', 'nope', 'file:', 'file:x'], active: 'nope' }, b: { tabs: [], open: true }, c: 5, d: { tabs: ['files'], active: 'files', open: false } }));
  assert.deepEqual(got, { a: { tabs: ['preview', 'file:x'], active: 'file:x', open: true }, b: { tabs: [], active: null, open: true }, d: { tabs: ['files'], active: 'files', open: false } });
  let many: Record<string, PanelTabs> = {};
  for (let i = 0; i < 5; i++) many = setOne(many, `t${i}`, openTab(CLOSED, 'preview'));
  many = setOne(many, 't0', openTab(CLOSED, 'files'));
  assert.deepEqual(Object.keys(readAll(writeAll(many, 3))), ['t3', 't4', 't0']);
});

test('keep only: tools that cannot show go; with none left the panel closes, so + shows the launcher', () => {
  const s: PanelTabs = { tabs: ['details', 'files'], active: 'files', open: true };
  const noDetails = (id: TabId) => id !== 'details';
  assert.deepEqual(keepOnly(s, noDetails), { tabs: ['files'], active: 'files', open: true });
  assert.equal(keepOnly(s, all), s);
  const left = keepOnly(closeTab(s, 'files'), noDetails);
  assert.deepEqual(left, CLOSED);
  assert.equal(panelMode(showPanel(left), []), 'empty');
});
