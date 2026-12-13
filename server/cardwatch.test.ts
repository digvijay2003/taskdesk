import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatEvent } from './store.ts';
import { browserStep, checkEvery, checkWatches, parseWatch, resetWatchState, signInPage, WATCH_MS, watchedCards, type CardWatch, type WatchDeps } from './cardwatch.ts';

const SIGNIN = 'https://app.example.com/login';

const ask = (over: Partial<Extract<ChatEvent, { kind: 'ask' }>> & { watch?: CardWatch } = {}): ChatEvent => ({
  id: 'a1',
  at: 1_000,
  kind: 'ask',
  question: 'Sign in to Example',
  options: [],
  links: [],
  commands: [],
  watch: { command: 'gh auth status' },
  ...over,
});

test('parseWatch: a non-empty command, not too long', () => {
  assert.equal(parseWatch('  gh auth status '), 'gh auth status');
  assert.equal(typeof parseWatch(''), 'object');
  assert.equal(typeof parseWatch(42), 'object');
  assert.equal(typeof parseWatch('x'.repeat(5000)), 'object');
});

test('watchedCards: open cards with a command or a browser watch, not done, not answered, not too old', () => {
  assert.equal(watchedCards([ask()], 2_000).length, 1);
  assert.equal(watchedCards([ask({ watch: { browser: true }, browser: SIGNIN })], 2_000).length, 1);
  assert.equal(watchedCards([ask({ watch: {} })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ answered: true })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ closed: 'x' })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ deciding: true })], 2_000).length, 0);
  assert.equal(watchedCards([ask({ watch: { command: 'true', done: 5 } })], 2_000).length, 0);
  assert.equal(watchedCards([ask()], 1_000 + WATCH_MS + 1).length, 0);
  assert.equal(watchedCards([{ ...ask(), hidden: 'rewound' } as ChatEvent], 2_000).length, 0);
});

test('checkEvery: 10 s at first, then less often', () => {
  assert.equal(checkEvery(0), 10_000);
  assert.equal(checkEvery(20 * 60_000), 30_000);
  assert.equal(checkEvery(2 * 3_600_000), 60_000);
});

test('signInPage: identity providers, login and consent pages; callbacks and app pages are not', () => {
  for (const u of [
    'https://accounts.google.com/v3/signin/identifier?continue=x',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=1',
    'https://github.com/login',
    'https://github.com/login/oauth/authorize?client_id=1',
    'https://github.com/sessions/two-factor',
    'https://auth.example.com/',
    'https://app.example.com/sign-in',
    'https://app.example.com/users/sign_in',
    'https://dash.example.com/?redirect_uri=https%3A%2F%2Fx',
    'https://api-1234.duosecurity.com/frame/v4/auth',
    'https://app.example.com/signup/complete-profile?next=/x',
  ])
    assert.equal(signInPage(u), true, u);
  for (const u of [
    'https://app.example.com/dashboard',
    'https://github.com/',
    'https://app.example.com/auth/callback?code=abc',
    'https://github.com/login/device/success',
    'https://myaccount.google.com/',
    'http://localhost:8976/oauth/callback?code=1',
    'about:blank',
    'not a url',
  ])
    assert.equal(signInPage(u), false, u);
});

test('browserStep: armed on a sign-in page, through after it stayed off them twice', () => {
  let s = { armed: false, hits: 0 };
  // The card's own page counts only when it is a sign-in page: a settings page shows no redirect to tell it.
  assert.equal(browserStep(s, 'https://app.example.com/settings/keys', 'https://app.example.com/settings/keys').state.armed, false);
  // A tab that never was on a sign-in page proves nothing.
  let r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  assert.deepEqual(r, { state: s, through: false });
  r = browserStep(s, SIGNIN, SIGNIN);
  assert.equal(r.state.armed, true);
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://accounts.google.com/signin/challenge/pwd');
  assert.equal(r.through, false);
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  assert.equal(r.through, false);
  s = r.state;
  // Back on a sign-in page (a redirect chain): starts over.
  r = browserStep(s, SIGNIN, SIGNIN + '/');
  assert.equal(r.state.hits, 0);
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  s = r.state;
  r = browserStep(s, SIGNIN, 'https://app.example.com/home');
  assert.equal(r.through, true);
  // No tab: no progress.
  assert.equal(browserStep({ armed: true, hits: 1 }, SIGNIN, null).state.hits, 0);
});

function deps(evs: ChatEvent[], over: Partial<WatchDeps> = {}) {
  const done: { id: string; note: string }[] = [];
  const d: WatchDeps = {
    tasks: () => [{ id: 't1', asking: true, status: 'input' }],
    events: () => evs,
    run: async () => ({ code: 1, out: '' }),
    tab: async () => null,
    through: (_t, a, note) => {
      done.push({ id: a.id, note });
      (a as { answered?: boolean }).answered = true;
    },
    who: () => 'Alex',
    owner: () => null,
    ...over,
  };
  return { d, done };
}

test('checkWatches: a command that exits 0 answers the card once', async () => {
  resetWatchState();
  let code = 1;
  const runs: string[] = [];
  const evs = [ask()];
  const { d, done } = deps(evs, { run: async (_t, cmd) => (runs.push(cmd), { code, out: 'Logged in to github.com as alex\n' }) });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
  code = 0;
  // Not again before 10 s.
  await checkWatches(d, 5_000);
  assert.equal(done.length, 0);
  await checkWatches(d, 12_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /gh auth status/);
  assert.match(done[0].note, /Logged in to github\.com as alex/);
  assert.match(done[0].note, /Alex did the step/);
  await checkWatches(d, 30_000);
  assert.equal(done.length, 1);
  assert.deepEqual(runs, ['gh auth status', 'gh auth status']);
});

test('checkWatches: a server-browser sign-in answers the card once the tab left the sign-in pages', async () => {
  resetWatchState();
  const evs = [ask({ watch: { browser: true }, browser: SIGNIN })];
  const urls = [SIGNIN, 'https://accounts.google.com/o/oauth2/auth?x=1', 'https://app.example.com/projects', 'https://app.example.com/projects'];
  let i = 0;
  const { d, done } = deps(evs, { tab: async () => ({ url: urls[Math.min(i++, urls.length - 1)], title: 'Projects' }) });
  for (let k = 0; k < 3; k++) await checkWatches(d, 2_000 + k * 10_000);
  assert.equal(done.length, 0);
  await checkWatches(d, 40_000);
  assert.equal(done.length, 1);
  assert.match(done[0].note, /app\.example\.com\/projects/);
  assert.match(done[0].note, /"Projects"/);
});

test('checkWatches: skips archived tasks and tasks without an open card', async () => {
  resetWatchState();
  let runs = 0;
  const run = async () => (runs++, { code: 0, out: '' });
  await checkWatches(deps([ask()], { run, tasks: () => [{ id: 't1', asking: false, status: 'input' }] }).d, 2_000);
  await checkWatches(deps([ask()], { run, tasks: () => [{ id: 't1', asking: true, status: 'archived' }] }).d, 2_000);
  assert.equal(runs, 0);
});

test('checkWatches: a card the person answered while the check ran stays as it is', async () => {
  resetWatchState();
  const evs = [ask()];
  const { d, done } = deps(evs, {
    run: async () => {
      (evs[0] as { answered?: boolean }).answered = true;
      return { code: 0, out: '' };
    },
  });
  await checkWatches(d, 2_000);
  assert.equal(done.length, 0);
});

test('checkWatches: after a handover the command never runs as the new owner', async () => {
  resetWatchState();
  let runs = 0;
  const evs = [ask({ watch: { command: 'true', owner: 'alice' } })];
  const { d, done } = deps(evs, { run: async () => (runs++, { code: 0, out: '' }), owner: () => 'bob' });
  await checkWatches(d, 2_000);
  assert.equal(runs, 0);
  assert.equal(done.length, 0);
  const ok = deps(evs, { run: async () => (runs++, { code: 0, out: '' }), owner: () => 'alice' });
  resetWatchState();
  await checkWatches(ok.d, 2_000);
  assert.equal(runs, 1);
  assert.equal(ok.done.length, 1);
});
