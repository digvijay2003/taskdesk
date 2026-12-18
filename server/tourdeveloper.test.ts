// The welcome tour's "How will you use Dreamshift?" and Settings › App › Developer tools are one answer (issue #1132): the
// tour's step saves the switch, and a person whose answer is only in onboarding.json (an older server, a move from the
// computer) gets it from there, so the setup task never asks again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-tourdev-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.GH_CONFIG_DIR = path.join(dir, 'gh');

// As found on a 0.4.0-beta.1 server: the answer in onboarding.json, settings.json without the Developer switch.
fs.writeFileSync(path.join(data, 'onboarding.json'), JSON.stringify({ marks: { hello: { state: 'done', by: 'person', at: 1, value: 'Alex' }, use: { state: 'done', by: 'person', at: 2, value: { everyday: true, dev: true } } } }));
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ name: 'Alex', use: null, features: {} }));

const ob = await import('./onboarding.ts');
const { callApi } = await import('./tools.ts');
const { LOCAL_CTX } = await import('./ctx.ts');
const { getSettings } = await import('./settings.ts');
const { SETUP_ITEMS, sessionItems } = await import('./setupitems.ts');

test('tourDeveloper: only a done use step with a readable answer counts', () => {
  const t = (use?: import('./onboarding.ts').Mark) => ({ marks: use ? { use } : {} });
  assert.equal(ob.tourDeveloper(t()), undefined);
  assert.equal(ob.tourDeveloper(t({ state: 'skipped', by: 'person', at: 1 })), undefined);
  assert.equal(ob.tourDeveloper(t({ state: 'done', by: 'person', at: 1, value: { everyday: true, dev: true } })), true);
  assert.equal(ob.tourDeveloper(t({ state: 'done', by: 'person', at: 1, value: { everyday: true, dev: false } })), false);
  assert.equal(ob.tourDeveloper(t({ state: 'done', by: 'agent', at: 1, value: 'dev' })), true);
  assert.equal(ob.tourDeveloper(t({ state: 'done', by: 'person', at: 1, value: 'nonsense' })), undefined);
});

test('an answer only in onboarding.json reads as the Developer switch, and the next save keeps it in settings.json', async () => {
  assert.equal(getSettings(null).features.developer, true);
  const r = await callApi(LOCAL_CTX, 'GET', '/api/settings');
  assert.equal((r.body as { features: { developer?: boolean } }).features.developer, true);
  // The setup task's items follow it: GitHub is asked, not put off as for everyday work only.
  const github = SETUP_ITEMS.filter((i) => i.id === 'github');
  if (github.length) assert.deepEqual(sessionItems(github, { platform: 'server', developer: getSettings(null).features.developer }).ask.map((i) => i.id), ['github']);
  // Any save writes it into the file: one source of truth from then on.
  await callApi(LOCAL_CTX, 'POST', '/api/settings', { voice: false });
  const file = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')) as { features: { developer?: boolean } };
  assert.equal(file.features.developer, true);
});

test("the person's own switch wins over the tour's answer", async () => {
  const r = await callApi(LOCAL_CTX, 'POST', '/api/settings', { features: { developer: false } });
  assert.equal(r.status, 200);
  assert.equal(getSettings(null).features.developer, false);
});

test("the tour's use step saves the switch into settings.json itself", async () => {
  const r = await callApi({ ...LOCAL_CTX, via: 'task-1' }, 'POST', '/api/onboarding', { step: 'use', action: 'done', value: { everyday: true, dev: true } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const file = JSON.parse(fs.readFileSync(path.join(data, 'settings.json'), 'utf8')) as { features: { developer?: boolean } };
  assert.equal(file.features.developer, true);
});
