// The warning card before a sign-in that may lock the account (hardsites.ts, answerProposal in routes/tasks.ts):
// only the task's owner, by their own click, chooses Sign in anyway; the task's agent and other people get 403 and
// nothing is allowed. Not from the server allows nothing either.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-risky-'));
const data = path.join(dir, 'data');
fs.mkdirSync(path.join(data, 'events'), { recursive: true });
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');
process.env.TASKDESK_PEOPLE_HOME = path.join(dir, 'home');
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));

const store = await import('./store.ts');
const { callApi } = await import('./tools.ts');
const risky = await import('./hardsites.ts');
const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });

test('only the owner, by their own click, chooses Sign in anyway', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  risky.proposeRiskyLogin(t.id, 'facebook.com', 'business.facebook.com', 'Ann');
  const card = store.getEvents(t.id).find((e) => e.kind === 'ask' && e.proposal?.kind === 'risky-login')!;
  const agent = { person: 'ann', actor: { kind: 'agent' as const, taskId: t.id, person: 'ann' }, via: t.id };
  for (const who of [agent, ctx('bob')]) {
    const r = await callApi(who, 'POST', `/api/tasks/${t.id}/reply`, { text: 'risky-yes', askId: card.id });
    assert.equal(r.status, 403, JSON.stringify(r.body));
  }
  assert.equal(risky.riskyAllowed(t.id, 'facebook.com'), false);
  const ok = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'risky-yes', askId: card.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(risky.riskyAllowed(t.id, 'facebook.com'), true);
  assert.equal(risky.riskyAllowed(t.id, 'instagram.com'), false, 'only the site the card was about');
});

test('Not from the server allows nothing', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus', owner: 'ann' });
  risky.proposeRiskyLogin(t.id, 'instagram.com', 'www.instagram.com', 'Ann');
  const card = store.getEvents(t.id).find((e) => e.kind === 'ask' && e.proposal?.kind === 'risky-login')!;
  const r = await callApi(ctx('ann'), 'POST', `/api/tasks/${t.id}/reply`, { text: 'risky-no', askId: card.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(risky.riskyAllowed(t.id, 'instagram.com'), false);
});
