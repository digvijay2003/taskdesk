import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atZero, current, keysFor, left, press, remindRows, sayFor, start, typed, undo } from './practice.ts';
import { setLang, t } from './i18n.ts';

const k = (key: string, more: Partial<{ meta: boolean; ctrl: boolean; shift: boolean }> = {}) => ({ key, ...more });

test('the steps clear the inbox to zero: E, 1, H + time, ↵ + text', () => {
  let p = start();
  assert.equal(left(p), 4);
  assert.deepEqual(keysFor(p), ['E']);
  p = press(p, k('e'));
  assert.equal(current(p)?.id, 'signup');
  p = press(p, k('1'));
  assert.equal(p.tasks.find((t) => t.id === 'signup')?.answer, 'Yes, full width (Recommended)');
  assert.deepEqual(keysFor(p), ['H']);
  p = press(p, k('h'));
  assert.equal(p.mode, 'remind');
  p = press(typed(p, 'tom'), k('Enter'));
  assert.equal(p.tasks.find((t) => t.id === 'offsite')?.where, 'later');
  p = press(p, k('Enter'));
  assert.equal(p.mode, 'reply');
  p = press(typed(p, '$29'), k('Enter'));
  assert.ok(atZero(p));
  assert.equal(p.tasks.find((t) => t.id === 'pricing')?.answer, '$29');
});

test('a wrong key counts a miss and changes nothing', () => {
  let p = start();
  p = press(p, k('j'));
  p = press(p, k('1'));
  assert.equal(p.miss, 2);
  assert.equal(current(p)?.id, 'report');
  p = press(p, k('e', { meta: true }));
  assert.equal(p.miss, 3);
  p = press(p, k('E'));
  assert.equal(p.miss, 0);
});

test('Z puts the last step back on top of Needs you, with its old answer', () => {
  let p = press(press(start(), k('e')), k('1'));
  p = press(p, k('z'));
  assert.equal(current(p)?.id, 'signup');
  assert.equal(current(p)?.answer, undefined);
  p = undo(p);
  assert.equal(current(p)?.id, 'report');
  assert.equal(undo(p).said, 'Nothing to undo.');
});

test('the remind dialog and the reply box: empty input is a miss, esc closes', () => {
  let p = press(press(press(start(), k('e')), k('1')), k('h'));
  p = press(typed(p, 'xyz'), k('Enter'));
  assert.equal(p.mode, 'remind');
  assert.equal(p.miss, 1);
  p = press(p, k('Escape'));
  assert.equal(p.mode, 'list');
  p = press(press(p, k('h')), k('Enter'));
  p = press(p, k('Enter'));
  assert.equal(p.mode, 'reply');
  p = press(typed(p, '  '), k('Enter'));
  assert.equal(p.mode, 'reply');
  p = press(typed(p, '$29'), k('Enter', { shift: true }));
  assert.equal(p.mode, 'reply');
});

test('remind rows filter by word starts', () => {
  assert.deepEqual(remindRows('tom'), ['Tomorrow morning']);
  assert.deepEqual(remindRows('mo'), ['Tomorrow morning', 'Monday morning']);
  assert.equal(remindRows('').length, 4);
});

test('the remind hint names only times the practice accepts', () => {
  const { why } = sayFor(press(press(press(start(), k('e')), k('1')), k('h')));
  for (const ex of why.match(/“[^”]+”/g) ?? []) assert.ok(remindRows(ex.slice(1, -1)).length > 0, ex);
});

test('in German the remind rows are found by the words shown, and English still works', () => {
  setLang('de');
  try {
    assert.deepEqual(remindRows('morgen'), ['Tomorrow morning']);
    assert.deepEqual(remindRows('morgen früh'), ['Tomorrow morning']);
    assert.deepEqual(remindRows('heute abend'), ['This evening']);
    assert.deepEqual(remindRows('montag'), ['Monday morning']);
    assert.deepEqual(remindRows('woche'), ['In one week']);
    assert.deepEqual(remindRows('tom'), ['Tomorrow morning']);
    // The step itself: H, "morgen", ↵ puts the task away until tomorrow morning.
    const p = press(typed(press(press(press(start(), k('e')), k('1')), k('h')), 'morgen'), k('Enter'));
    assert.equal(p.mode, 'list');
    assert.equal(p.tasks.find((x) => x.id === 'offsite')?.where, 'later');
    assert.equal(p.said, 'Later: tomorrow morning.');
    // Every example the German hints name is a time the practice accepts.
    const { why } = sayFor(press(press(press(start(), k('e')), k('1')), k('h')));
    for (const hint of [t(why), t('No time like that. Try “tom”.'), t('type “tom”, then')])
      for (const ex of hint.match(/„[^“]+“/g) ?? []) assert.ok(remindRows(ex.slice(1, -1)).length > 0, `${hint}: ${ex}`);
    // The field's placeholder too: "Tippe eine Zeit: morgen, abend, woche".
    for (const ex of t('Type a time: tom, eve, week').split(': ')[1].split(', ')) assert.ok(remindRows(ex).length > 0, ex);
  } finally {
    setLang('en');
  }
  assert.deepEqual(remindRows('morgen'), []);
});

test('at zero Z brings the last task back', () => {
  let p = press(press(press(press(start(), k('e')), k('1')), k('h')), k('Enter'));
  p = press(typed(press(p, k('Enter')), '$29'), k('Enter'));
  assert.ok(atZero(p));
  p = press(p, k('z'));
  assert.equal(current(p)?.id, 'pricing');
  assert.equal(press(start(), k('x')).miss, 1);
});
