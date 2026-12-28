// The welcome tour on the server (server/onboarding.ts, the route in routes/setup.ts): every step can be done and
// skipped through the API, by the person or an outside agent, and the effects go through the existing settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-onboarding-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
// No real GitHub login can leak in: gh reads its config from here.
process.env.GH_CONFIG_DIR = path.join(dir, 'gh');

const ob = await import('./onboarding.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');
const { loadStored } = await import('./setupitems.ts');
// The same first step on a computer and on a server: the name (the install step is gone).
const firstStep = 'hello';

type View = { steps: { id: string; state: string; by?: string; value?: unknown; how: string }[]; current: string | null; finished: boolean; cloudWelcome?: true; note?: string; then?: string };
const agent: import('./ctx.ts').Ctx = { ...LOCAL_CTX, via: 'task-1' };
const post = async (body: Record<string, unknown>, ctx = agent) => callApi(ctx, 'POST', '/api/onboarding', body);
const get = async () => (await callApi(LOCAL_CTX, 'GET', '/api/onboarding')).body as View;

test('the step list: name and use, the AI setup, computer use only on a Mac, no install step anywhere, an app list cleaned', () => {
  assert.deepEqual(ob.defaultSteps(false), ['hello', 'use', 'model', 'github', 'intro']);
  assert.deepEqual(ob.defaultSteps(true), ['hello', 'use', 'model', 'github', 'computer', 'access', 'intro']);
  assert.ok(!(ob.TOUR_STEPS as string[]).includes('install'));
  // An app that registers its screens in any order gets the wizard's order back; an older app's 'install' drops out.
  assert.deepEqual(ob.cleanSteps(['hello', 'use', 'install', 'model'], false), ['hello', 'use', 'model']);
  assert.deepEqual(ob.defaultSteps(false, true), ['hello', 'use', 'model', 'github', 'intro']);
  assert.deepEqual(ob.defaultSteps(true, true), ['hello', 'use', 'model', 'github', 'computer', 'access', 'intro']);
  assert.deepEqual(ob.cleanSteps(['intro', 'hello', 'intro', 'nope'], true), ['hello', 'intro']);
  assert.deepEqual(ob.cleanSteps(['install', 'model'], false, true), ['model']);
  // The permissions screen only together with its question, and never off a Mac.
  assert.deepEqual(ob.cleanSteps(['hello', 'access'], true), ['hello']);
  assert.deepEqual(ob.cleanSteps(['hello', 'computer', 'access'], false), ['hello']);
  // On a server the question is about the person's computer: Windows and Linux ask it alone, a Mac with its permissions.
  assert.deepEqual(ob.cleanSteps(['hello', 'model', 'computer', 'intro'], false, true), ['hello', 'model', 'computer', 'intro']);
  assert.deepEqual(ob.cleanSteps(['hello', 'computer', 'access'], false, true), ['hello', 'computer', 'access']);
  assert.deepEqual(ob.cleanSteps(['hello', 'access'], false, true), ['hello']);
  assert.equal(ob.cleanSteps('x', true), null);
});

test('marks: the current step is the first open one; computer off skips the permissions', () => {
  let t: import('./onboarding.ts').Tour = { marks: {} };
  const steps = ob.ALL_STEPS;
  assert.equal(ob.currentStep(t, steps), 'hello');
  t = ob.mark(t, 'hello', 'done', 'person', 'Alex', 1);
  t = ob.mark(t, 'use', 'skip', 'agent', undefined, 2);
  assert.equal(ob.currentStep(t, steps), 'model');
  t = ob.mark(t, 'computer', 'done', 'agent', 'off', 3);
  assert.equal(ob.stepState(t, 'access'), 'skipped');
  t = ob.mark(t, 'computer', 'reopen', 'agent');
  assert.equal(ob.stepState(t, 'access'), 'open');
  t = ob.mark(t, 'computer', 'done', 'agent', 'on');
  assert.equal(ob.stepState(t, 'access'), 'open');
  assert.equal(ob.computerOn('maybe'), null);
  assert.deepEqual(ob.usesOf({ dev: true }), { everyday: false, dev: true });
  assert.equal(ob.usesOf({ dev: false, everyday: false }), null);
  const v = ob.view(t, steps, false);
  assert.equal(v.steps.find((s) => s.id === 'hello')?.by, 'person');
  assert.ok(v.steps.every((s) => s.how.length > 20));
});

test('a hosted welcome is acknowledged once and leaves the shared setup steps open', async (t) => {
  const keys = ['TASKDESK_MODE', 'TASKDESK_CLOUD_URL'] as const;
  const old = keys.map((key) => process.env[key]);
  const tour = ob.loadTour(null);
  t.after(() => {
    keys.forEach((key, i) => { if (old[i] === undefined) delete process.env[key]; else process.env[key] = old[i]; });
    ob.saveTour(null, tour);
  });
  process.env.TASKDESK_MODE = 'server';
  process.env.TASKDESK_CLOUD_URL = 'https://cloud.example.com';
  const first = await get();
  assert.equal(first.cloudWelcome, true);
  assert.equal(first.current, firstStep);
  const r = await post({ action: 'welcome' }, LOCAL_CTX);
  assert.equal(r.status, 200);
  const resumed = await get();
  assert.equal(resumed.cloudWelcome, undefined);
  assert.equal(resumed.finished, false);
  assert.deepEqual(resumed.steps, first.steps);
  const acknowledgedAt = ob.loadTour(null).cloudWelcomeAt;
  assert.ok(acknowledgedAt);
  await post({ action: 'welcome' }, LOCAL_CTX);
  assert.equal(ob.loadTour(null).cloudWelcomeAt, acknowledgedAt);
  assert.equal(ob.view(tour, ob.ALL_STEPS, false).cloudWelcome, undefined);
  assert.equal(ob.view(tour, ob.ALL_STEPS, true, true).cloudWelcome, undefined);
  const profile = path.join(dir, 'data', 'cloud-owner.json');
  fs.writeFileSync(profile, JSON.stringify({ person: 'owner', firstName: 'Élodie' }));
  t.after(() => fs.unlinkSync(profile));
  assert.equal(ob.cloudFirstName('owner'), 'Élodie');
  assert.equal(ob.cloudFirstName('teammate'), undefined);
  assert.equal(ob.cloudFirstName(null), undefined);
  for (const dev of [false, true]) {
    let path = ob.mark(tour, 'hello', 'skip', 'person');
    path = ob.mark(path, 'use', 'done', 'person', { everyday: true, dev });
    path = ob.mark(path, 'model', 'done', 'person');
    assert.equal(ob.currentStep(path, ['hello', 'use', 'model', 'github', 'intro']), dev ? 'github' : 'intro');
  }
});

test('an agent skips every step and finishes the tour through the API alone', async () => {
  const first = await get();
  assert.equal(first.current, firstStep);
  const macSteps = process.platform === 'darwin' ? ['computer', 'access'] : []; // the tour asks about computer use on a Mac only
  assert.deepEqual(first.steps.map((s) => s.id), ['hello', 'use', 'model', 'github', ...macSteps, 'intro']);
  assert.equal(first.finished, false);
  // An older agent that still posts the gone install step: accepted, nothing changes, a note says where it went.
  for (const action of ['done', 'skip']) {
    const inst = await post({ step: 'install', action });
    assert.equal(inst.status, 200);
    const v = inst.body as View;
    assert.match(v.note ?? '', /no longer part of the tour/);
    assert.equal(v.current, firstStep);
    assert.ok(!v.steps.some((s) => s.id === 'install'));
  }
  for (const s of first.steps) {
    const r = await post({ step: s.id, action: 'skip' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
  const all = await get();
  assert.ok(all.steps.every((s) => s.state === 'skipped' && s.by === 'agent'));
  assert.equal(all.current, null);
  // A skip of the model puts its checklist item on Later, as the tour's own button does.
  const stored = loadStored(null);
  assert.ok(stored.skipped.model);
  const fin = await post({ action: 'finish', then: 'agent' });
  assert.equal(fin.status, 200);
  const done = fin.body as View;
  assert.equal(done.finished, true);
  assert.match(done.note ?? '', /No model is ready/);
  assert.ok(getSettings(null).onboardedAt);
});

test('done runs the effect, and is refused while it is not true', async () => {
  // Start over: reopen every step and the tour.
  await callApi(LOCAL_CTX, 'POST', '/api/settings', { onboarded: false });
  // An app (or agent) that registers the older steps too: they still work.
  await post({ action: 'steps', steps: ob.ALL_STEPS }, LOCAL_CTX);
  for (const s of (await get()).steps) await post({ step: s.id, action: 'reopen' });
  assert.equal((await get()).current, firstStep);

  assert.equal((await post({ step: 'hello', action: 'done', value: 'Alex' })).status, 200);
  assert.equal(getSettings(null).name, 'Alex');
  assert.equal((await post({ step: 'use', action: 'done', value: {} })).status, 400);
  assert.equal((await post({ step: 'use', action: 'done', value: { everyday: true, dev: false } })).status, 200);
  assert.equal(getSettings(null).features.developer, false);

  const model = await post({ step: 'model', action: 'done' });
  assert.equal(model.status, 409);
  assert.match((model.body as { error: string }).error, /No model is ready/);
  const gh = await post({ step: 'github', action: 'done' });
  assert.equal(gh.status, 409);
  assert.match((gh.body as { error: string }).error, /GitHub is not signed in/);

  // A step this install does not have, an unknown action.
  assert.equal((await post({ step: 'nope', action: 'done' })).status, 400);
  assert.equal((await post({ step: 'hello', action: 'maybe' })).status, 400);

  // The person's own clicks are marked as the person's.
  const p = (await post({ step: 'intro', action: 'done' }, LOCAL_CTX)).body as View;
  assert.equal(p.steps.find((s) => s.id === 'intro')?.by, 'person');
  // Name and use are done above: the first open step is the AI setup's first.
  assert.equal(p.current, 'model');
  // An outside agent over plain HTTP says who it is.
  const o = (await post({ step: 'intro', action: 'skip', by: 'agent' }, LOCAL_CTX)).body as View;
  assert.equal(o.steps.find((s) => s.id === 'intro')?.by, 'agent');

  // The app registers its screens; then they are the list.
  const reg = (await post({ action: 'steps', steps: ['hello', 'use', 'intro'] }, LOCAL_CTX)).body as View;
  assert.deepEqual(reg.steps.map((s) => s.id), ['hello', 'use', 'intro']);
  assert.equal(reg.current, null);
  assert.equal((await post({ step: 'model', action: 'skip' })).status, 404);
});

test('the Passwords setup step: an agent turns the Passwords feature on before sending the person there', async () => {
  const logins = (await import('./setupitems.ts')).SETUP_ITEMS.find((i) => i.id === 'logins')!;
  assert.match(logins.agent.how, /POST \/api\/settings` with `\{features: \{passwords: true\}\}/);
  assert.ok(logins.manual?.steps.some((s) => s.includes('its Passwords switch')));
  const r = await callApi(agent, 'POST', '/api/settings', { features: { passwords: true } });
  assert.equal(r.status, 200);
  assert.equal(getSettings(null).features.passwords, true);
});

test('computer use (#1373): with the permissions screen next, only that screen turns it on; its Skip installs nothing', () => {
  const fx = ob.computerEffect;
  // A Mac's own service: the yes only answers the question (nothing saved, so the desktop app installs nothing yet).
  assert.deepEqual(fx('computer', 'done', { value: 'on', permissions: true }), { item: 'unskip' });
  // The permissions screen's Next (or its Install/Allow) is the yes that turns it on.
  assert.deepEqual(fx('access', 'done', { permissions: true }), { computerUse: true, item: 'unskip' });
  // Its Skip: not now. Computer use off (no install, no daemon, no macOS prompt), the checklist item Later.
  assert.deepEqual(fx('access', 'skip', { permissions: true }), { computerUse: false, item: 'skip' });
  assert.deepEqual(fx('access', 'skip', { permissions: true, current: false }), { computerUse: false, item: 'skip' });
  // Already on (the tour again from ⌘K, Cua Driver set up before): Skip leaves it on.
  assert.deepEqual(fx('access', 'skip', { permissions: true, current: true }), { item: 'skip' });
  // A no, or Not now, on the question: off and declined, wherever.
  assert.deepEqual(fx('computer', 'done', { value: 'off', permissions: true }), { computerUse: false, item: 'decline' });
  assert.deepEqual(fx('computer', 'skip', { permissions: true }), { computerUse: false, item: 'decline' });
  assert.equal(fx('computer', 'done', { value: 'maybe', permissions: true }), null);
  // A server (no permissions screen for the person's computer): the yes turns it on at once, as before; 'access' does nothing.
  assert.deepEqual(fx('computer', 'done', { value: 'on', permissions: false }), { computerUse: true, item: 'unskip' });
  assert.deepEqual(fx('access', 'skip', { permissions: false }), {});
  assert.deepEqual(fx('access', 'done', { permissions: false }), {});
});
