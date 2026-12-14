// Agents may do in Bot settings what a person does (also a Bot on itself); a higher budget is only a proposal the
// person approves on a card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-botagent-'));
fs.mkdirSync(path.join(dir, 'data', 'events'), { recursive: true });
process.env.TASKDESK_DATA = path.join(dir, 'data');
process.env.HOME = dir;
process.env.TASKDESK_MOBILE = '0';
process.env.TASKDESK_CLAUDE = path.join(dir, 'no-claude');

const store = await import('./store.ts');
const { callApi, resolveSelfPath, taskdeskTools } = await import('./tools.ts');
const { agentAppend } = await import('./prompts.ts');
const { LOCAL_CTX } = await import('./ctx.ts');

test('an agent renames its own Bot and changes its job; a higher budget waits for the person’s card', async () => {
  const t = store.createTask({ prompt: 'x', cwd: dir, model: 'opus' });
  const person = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/bot`, { name: 'OSS Bot', face: '🤖', job: 'Keep the OSS repo healthy.', level: 1, budget: 10 });
  assert.equal(person.status, 200);
  assert.equal(store.getTask(t.id)!.title, '🤖 OSS Bot');
  const agent = { ...LOCAL_CTX, via: t.id };
  const rename = await callApi(agent, 'POST', `/api/tasks/${t.id}/bot`, { name: 'Linedesk OSS Manager', job: 'Own the public repo.' });
  assert.equal(rename.status, 200, JSON.stringify(rename.body));
  assert.equal(store.getTask(t.id)!.bot!.name, 'Linedesk OSS Manager');
  assert.equal(store.getTask(t.id)!.title, '🤖 Linedesk OSS Manager');
  assert.equal((await callApi(agent, 'POST', `/api/tasks/${t.id}/bot`, { level: 0, budget: 5 })).status, 200);
  // An agent may lower or keep its level, but cannot raise it; the person can.
  const raise = await callApi(agent, 'POST', `/api/tasks/${t.id}/bot`, { level: 3 });
  assert.equal(raise.status, 403);
  assert.equal(store.getTask(t.id)!.bot!.level, 0);
  assert.equal((await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/bot`, { level: 3 })).status, 200);
  assert.equal(store.getTask(t.id)!.bot!.level, 3);
  const up = await callApi(agent, 'POST', `/api/tasks/${t.id}/bot`, { budget: 50, why: 'Two mailboxes' });
  assert.equal(up.status, 200);
  assert.equal((up.body as { budgetAsked?: boolean }).budgetAsked, true);
  assert.equal(store.getTask(t.id)!.bot!.budget, 5, 'not raised yet');
  const card = store.getEvents(t.id).find((e) => e.kind === 'ask' && e.proposal?.kind === 'budget') as Extract<ReturnType<typeof store.getEvents>[number], { kind: 'ask' }>;
  assert.match(card.question, /\$50\/month/);
  // A second ask while the card is open adds no card.
  await callApi(agent, 'POST', `/api/tasks/${t.id}/bot`, { budget: 60 });
  assert.equal(store.getEvents(t.id).filter((e) => e.kind === 'ask' && e.proposal?.kind === 'budget').length, 1);
  // The agent cannot approve its own card.
  const self = await callApi(agent, 'POST', `/api/tasks/${t.id}/reply`, { text: 'budget-yes', askId: card.id });
  assert.equal(self.status, 403);
  assert.equal(store.getTask(t.id)!.bot!.budget, 5);
  // The person's click does.
  const ok = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/reply`, { text: 'budget-yes', askId: card.id });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(store.getTask(t.id)!.bot!.budget, 50);
  assert.equal((await callApi(agent, 'POST', `/api/tasks/${t.id}/bot`, { off: true })).status, 200);
  assert.equal(store.getTask(t.id)!.bot, null);
});

test('a session can turn itself into a Bot through the api tool using /api/tasks/self/bot', async () => {
  assert.equal(resolveSelfPath('/api/tasks/self/bot', 'abc123'), '/api/tasks/abc123/bot');
  assert.equal(resolveSelfPath('/api/tasks/this/bot', 'abc123'), '/api/tasks/abc123/bot');
  assert.equal(resolveSelfPath('/api/issues/self', 'abc123'), '/api/issues/task:abc123');
  assert.equal(resolveSelfPath('/api/issues?task=self', 'abc123'), '/api/issues?task=abc123');
  assert.equal(resolveSelfPath('/api/tasks/self', 'abc123'), '/api/tasks/abc123');
  assert.equal(resolveSelfPath('/api/tasks/self?x=1', 'abc123'), '/api/tasks/abc123?x=1');
  assert.equal(resolveSelfPath('/api/tasks/selfie/bot', 'abc123'), '/api/tasks/selfie/bot');
  assert.equal(resolveSelfPath('/api/bots', 'abc123'), '/api/bots');

  assert.match(agentAppend('Ann'), /\/api\/tasks\/self\/bot/);

  const t = store.createTask({ prompt: 'make yourself a bot', cwd: dir, model: 'opus' });
  const tools = taskdeskTools(t.id, () => ({ ask: null, done: null }));
  const apiTool = tools.find((x) => x.name === 'api')!;
  // An agent creating a new Bot cannot self-grant level 2 or 3.
  const high = await apiTool.handler({
    method: 'POST',
    path: '/api/tasks/self/bot',
    body: { name: 'Growth Bot', face: '🚀', job: 'Own organic growth.', level: 3, company: 'Acme' },
  });
  assert.equal(high.isError, true);
  assert.equal(store.getTask(t.id)!.bot, undefined);

  const res = await apiTool.handler({
    method: 'POST',
    path: '/api/tasks/self/bot',
    body: { name: 'Growth Bot', face: '🚀', job: 'Own organic growth.', level: 1, company: 'Acme' },
  });
  assert.equal(res.isError, undefined, res.content[0]?.text);
  const updated = store.getTask(t.id)!;
  assert.equal(updated.bot?.name, 'Growth Bot');
  assert.equal(updated.bot?.face, '🚀');
  assert.equal(updated.bot?.level, 1);
  assert.equal(updated.bot?.company, 'Acme');
  assert.equal(updated.title, '🚀 Growth Bot');
});

test('a new Bot gets its folder on disk, and its agent reads it with GET /api/tasks/self/bot', async () => {
  const t = store.createTask({ prompt: 'hire', cwd: dir, model: 'opus' });
  const apiTool = taskdeskTools(t.id, () => ({ ask: null, done: null })).find((x) => x.name === 'api')!;
  const none = await apiTool.handler({ method: 'GET', path: '/api/tasks/self/bot' });
  assert.equal(none.isError, undefined, none.content[0]?.text);
  assert.equal(JSON.parse(none.content[0].text.replace(/^200: /, '')).bot, null, 'not a Bot yet');

  const made = await callApi(LOCAL_CTX, 'POST', `/api/tasks/${t.id}/bot`, { name: 'Docs Bot', job: 'Keep the docs current.' });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const want = `~/.taskdesk/bots/docs-bot-${t.id.slice(0, 6)}`;
  assert.equal(store.getTask(t.id)!.bot!.dir, want);
  assert.ok(fs.statSync(path.join(dir, want.slice(2))).isDirectory(), 'the folder exists before the agent writes bot.md');

  const got = await apiTool.handler({ method: 'GET', path: '/api/tasks/self/bot' });
  assert.equal(got.isError, undefined, got.content[0]?.text);
  const body = JSON.parse(got.content[0].text.replace(/^200: /, '')) as { bot: { dir: string; name: string } };
  assert.equal(body.bot.dir, want);
  assert.equal(body.bot.name, 'Docs Bot');
});
