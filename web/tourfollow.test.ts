import { test } from 'node:test';
import assert from 'node:assert/strict';
import { END, back, type ScreenId } from './setupflow.ts';
import { follow, stepMark, type TourStep } from './tourfollow.ts';

test('the server\'s steps: Back onto a done screen stays; a resume and an agent move on, only to a screen that applies', () => {
  const c = { app: false, onServer: true, canLocal: false, computer: false, mac: false, bring: false, keys: true };
  const tour = (done: Record<string, unknown>): TourStep[] =>
    ['hello', 'use', 'model', 'github', 'intro'].map((id) => (id in done ? { id, state: 'done', at: 1, value: done[id] } : { id, state: 'open' }));
  const at = (dev: boolean | undefined, screen: ScreenId = 'model') => ({ at: screen, history: ['hello' as const], answers: { dev } });
  const modelDone = tour({ hello: 'Alice', use: { dev: false }, model: undefined });

  // Back onto the AI account, done by the person: the step is as it was when the screen came up, however often it is read.
  assert.equal(follow(at(false), c, modelDone, stepMark(modelDone, 'model')), null);
  assert.equal(follow(at(true), c, modelDone, stepMark(modelDone, 'model')), null);

  // Resumed there (null), or an agent did it while it was open: on, with GitHub only for code.
  const open = stepMark(tour({}), 'model');
  for (const seen of [null, open]) {
    assert.equal(follow(at(true), c, modelDone, seen)?.at, 'github');
    const on = follow(at(false), c, modelDone, seen)!;
    assert.equal(on.at, 'intro');
    assert.equal(back(on).at, 'model');
  }
  // Bringing work along has no step: a resume shows it, an agent's step goes on to the next step.
  assert.equal(follow(at(false), { ...c, bring: true }, modelDone, null)?.at, 'bring');
  assert.equal(follow(at(false), { ...c, bring: true }, modelDone, open)?.at, 'intro');
  // P1 answered by an agent: its answer says whether GitHub applies, and the flow keeps it.
  const agent = follow(at(undefined), c, tour({ hello: 'Alice', use: { dev: true }, model: undefined }), open)!;
  assert.equal(agent.at, 'github');
  assert.equal(agent.answers.dev, true);

  // The screen's own step open, half of P1 done, or a screen without a step: it stays.
  assert.equal(follow(at(false), c, tour({ hello: 'Alice' }), null), null);
  assert.equal(follow(at(undefined, 'hello'), c, tour({ hello: 'Alice' }), 'open:'), null);
  assert.equal(follow(at(false, 'bring'), c, modelDone, ''), null);

  // Nothing left that applies: an agent's last step ends the tour, a resume stays.
  const rest = tour({ hello: 'Alice', use: { dev: false }, model: undefined, intro: undefined });
  assert.equal(follow(at(false), c, rest, open)?.at, END);
  assert.equal(follow(at(false), c, rest, null), null);
});
