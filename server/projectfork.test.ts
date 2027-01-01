// A fork stays in the project of the chat it comes from (POST /api/tasks/:id/fork), on a shared server in the sidebar
// of the chat's owner: else its agent would lose the project's instructions, chats and files (projectcontext.ts).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-project-fork-'));
process.env.TASKDESK_DATA = data;
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('alice')] }));
const { addEvent, createTask, getTask } = await import('./store.ts');
const { getSettings, saveSettings } = await import('./settings.ts');
const { projectInstructions } = await import('./projectcontext.ts');
const { callApi } = await import('./tools.ts');
after(() => fs.rmSync(data, { recursive: true, force: true }));

test('a fork is in its chat\'s project and its agent gets the project\'s instructions', async () => {
  const { id } = createTask({ cwd: data, model: 'opus', prompt: 'Plan', owner: 'alice' });
  const eventId = addEvent(id, { kind: 'user', text: 'Plan', by: 'person', mode: 'continue' }).id;
  saveSettings({ sidebar: { sort: 'folders', projects: [{ id: 'p1', name: 'Launch', instructions: 'Run the targeted tests.' }], taskProjects: { [id]: 'p1' } } }, 'alice');
  const r = await callApi({ person: 'alice', actor: { kind: 'person', person: 'alice' } }, 'POST', `/api/tasks/${id}/fork`, { eventId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const next = getTask((r.body as { newTaskId: string }).newTaskId)!;
  const { sidebar } = getSettings('alice');
  assert.equal(sidebar.taskProjects[next.id], 'p1');
  assert.match(projectInstructions(next, sidebar), /Run the targeted tests\./);
});
