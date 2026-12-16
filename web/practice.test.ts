import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleared, coachFor, STEPS } from './practice.ts';
import { finishWork, handle, nextFinish, seed } from './demo.ts';
import data from './demo.json' with { type: 'json' };
import { setLang, t } from './i18n.ts';

const now = 1_800_000_000_000;
const act = (s: ReturnType<typeof seed>, id: string, body: { action: string } & Record<string, unknown>) => handle(s, 'POST', `/api/tasks/${id}/${body.action}`, body, now);

test('the steps are the practice of demo.json, each a task in Needs you at the start', () => {
  assert.deepEqual(STEPS, data.practice);
  const s = seed(now);
  for (const st of STEPS) assert.equal(cleared(s.tasks.find((t) => t.id === st.task), now), false, st.task);
});

test('the coach follows the real demo: E, 1, H + time, ↵ + text clear Needs you to zero', () => {
  const s = seed(now);
  const [a, o, l, r] = STEPS.map((x) => x.task);
  let c = coachFor(s.tasks, a, false, now);
  assert.ok(!c.zero && c.task === a && c.open);
  assert.deepEqual(!c.zero && c.keys, ['E']);
  act(s, a, { action: 'archive' });
  c = coachFor(s.tasks, a, false, now);
  // The archived task stays open: the coach says to open the next one.
  assert.ok(!c.zero && c.task === o && !c.open);
  assert.deepEqual(!c.zero && c.keys, ['J', 'K']);
  const inBox = coachFor(s.tasks, a, true, now);
  assert.deepEqual(!inBox.zero && inBox.keys, ['esc']);
  const pick = coachFor(s.tasks, o, false, now);
  assert.deepEqual(!pick.zero && pick.keys, ['1']);
  act(s, o, { action: 'reply', text: 'US', askId: 'x' });
  c = coachFor(s.tasks, l, false, now);
  assert.equal(!c.zero && c.done, 2);
  assert.deepEqual(!c.zero && c.keys, ['H']);
  const typing = coachFor(s.tasks, l, true, now);
  assert.equal(!typing.zero && typing.type, 'tom');
  act(s, l, { action: 'remind', until: now + 86_400_000 });
  c = coachFor(s.tasks, r, false, now);
  assert.deepEqual(!c.zero && c.keys, ['↵']);
  act(s, r, { action: 'reply', text: 'German and French' });
  c = coachFor(s.tasks, r, false, now);
  assert.ok(c.zero);
  assert.equal(c.done, 4);
});

test('the coach takes the step of whichever practice task is open', () => {
  const s = seed(now);
  const later = STEPS.find((x) => x.need === 'later')!.task;
  const c = coachFor(s.tasks, later, false, now);
  assert.ok(!c.zero && c.task === later && c.open);
  assert.deepEqual(!c.zero && c.keys, ['H']);
});

test('Z (the app undoing an archive) brings the step back', () => {
  const s = seed(now);
  const a = STEPS[0].task;
  act(s, a, { action: 'archive' });
  act(s, a, { action: 'unarchive' });
  const c = coachFor(s.tasks, a, false, now);
  assert.ok(!c.zero && c.task === a && c.done === 0);
});

test('in the practice no work ends, so nothing comes back into Needs you', () => {
  const s = seed(now);
  s.still = true;
  act(s, STEPS[3].task, { action: 'reply', text: 'German' });
  assert.deepEqual(finishWork(s, now + 3_600_000), []);
  assert.equal(nextFinish(s), null);
  assert.ok(cleared(s.tasks.find((t) => t.id === STEPS[3].task), now + 3_600_000));
});

test('a reminder that ran out counts as back in Needs you', () => {
  assert.equal(cleared({ id: 'x', status: 'input', remindAt: now - 1 }, now), false);
  assert.equal(cleared({ id: 'x', status: 'input', remindAt: now + 1 }, now), true);
});

test('every line the coach says has German', () => {
  setLang('de');
  try {
    const s = seed(now);
    const said = new Set<string>();
    for (const st of STEPS) for (const typing of [false, true]) for (const open of [st.task, null]) {
      const c = coachFor(s.tasks.filter((t) => STEPS.findIndex((x) => x.task === t.id) >= STEPS.indexOf(st) || !STEPS.some((x) => x.task === t.id)), open, typing, now);
      if (!c.zero) said.add(c.say).add(c.why);
    }
    for (const line of said) assert.notEqual(t(line), line, line);
  } finally {
    setLang('en');
  }
});
