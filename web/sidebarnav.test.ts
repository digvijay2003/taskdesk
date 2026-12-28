import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepSidebar } from './sidebarnav.ts';

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

test('steps within an open drawer instead of jumping to the main list', () => {
  const mainRows = rows('m1', 'm2');
  const archived = rows('a1', 'a2', 'a3');
  assert.equal(
    stepSidebar({ rowSel: 'a2', delta: 1, mainRows, openDrawers: [archived], lastIndex: 0 })?.id,
    'a3',
  );
  assert.equal(
    stepSidebar({ rowSel: 'a2', delta: -1, mainRows, openDrawers: [archived], lastIndex: 0 })?.id,
    'a1',
  );
  // Wraps inside the drawer
  assert.equal(
    stepSidebar({ rowSel: 'a3', delta: 1, mainRows, openDrawers: [archived], lastIndex: 0 })?.id,
    'a1',
  );
  assert.equal(
    stepSidebar({ rowSel: 'a1', delta: -1, mainRows, openDrawers: [archived], lastIndex: 0 })?.id,
    'a3',
  );
});

test('drawer navigation works even when mainRows is empty and ignores mainFilter', () => {
  const archived = rows('a1', 'a2');
  assert.equal(
    stepSidebar({
      rowSel: 'a1',
      delta: 1,
      mainRows: [],
      openDrawers: [archived],
      lastIndex: 0,
      mainFilter: () => false,
    })?.id,
    'a2',
  );
});

test('when the drawer is closed, falls back to the main list', () => {
  const mainRows = rows('m1', 'm2');
  assert.equal(
    stepSidebar({ rowSel: 'a2', delta: 1, mainRows, openDrawers: [], lastIndex: 0 })?.id,
    'm1',
  );
});

test('when the selected row is in mainRows, stays in mainRows and respects mainFilter', () => {
  const mainRows = rows('m1', 'm2', 'm3');
  const archived = rows('a1', 'a2');
  assert.equal(
    stepSidebar({
      rowSel: 'm1',
      delta: 1,
      mainRows,
      openDrawers: [archived],
      lastIndex: 0,
      mainFilter: (t) => t.id !== 'm2',
    })?.id,
    'm3',
  );
});
