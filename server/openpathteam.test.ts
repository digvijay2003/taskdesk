import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// A shared server: a path clicked in the chat (server/openpath.ts) opens only for the chat's owner, and only a file the
// owner owns, like the agent's open_local_browser and the Files tab.
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-openpath-team-data-'));
const homes = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'td-openpath-team-homes-')));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = homes;
for (const u of ['td-ann', 'td-bob']) fs.mkdirSync(path.join(homes, u));
// Cleo's home belongs to another Linux user than the service, as on a real shared server (root's /usr stands in for it).
fs.symlinkSync('/usr', path.join(homes, 'td-cleo'));
const person = (id: string) => ({ id, name: id, linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann'), person('bob'), person('cleo')] }));
const work = path.join(homes, 'td-ann', 'work');
fs.mkdirSync(work);
fs.writeFileSync(path.join(work, 'plan.md'), '# Plan\n');

const { reloadPeople } = await import('./people.ts');
const orig = console.error;
console.error = () => {};
reloadPeople();
console.error = orig;
const { createTask } = await import('./store.ts');
const { callApi } = await import('./tools.ts');
after(() => fs.rmSync(homes, { recursive: true, force: true }));

const ctx = (p: string) => ({ person: p, actor: { kind: 'person' as const, person: p } });
const open = (who: string, taskId: string, p: string) => callApi(ctx(who), 'POST', `/api/tasks/${taskId}/open-path`, { path: p });

test("shared server: the owner opens their file; a teammate who reads the chat may not", async () => {
  const task = createTask({ prompt: 'p', cwd: work, model: 'sonnet', owner: 'ann' });
  const mine = await open('ann', task.id, 'plan.md:3');
  assert.equal(mine.status, 200, JSON.stringify(mine.body));
  const home = await open('ann', task.id, '~/work/plan.md');
  assert.equal(home.status, 200, JSON.stringify(home.body));
  const teammate = await open('bob', task.id, 'plan.md');
  assert.equal(teammate.status, 403);
});

test("shared server: a file the chat's owner does not own does not open", { skip: process.getuid?.() === 0 && "/usr is root's own" }, async () => {
  const task = createTask({ prompt: 'p', cwd: '/usr', model: 'sonnet', owner: 'cleo' });
  const r = await open('cleo', task.id, path.join(work, 'plan.md'));
  assert.equal(r.status, 404, JSON.stringify(r.body));
});
