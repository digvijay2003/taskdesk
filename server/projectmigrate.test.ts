// Sidebar folders become projects (web/sidesort.ts sidebarOf) per person on a shared server: each person's own
// settings file, the same ids on every read, the old shape kept once on the first save, nothing of anyone else's touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-project-migrate-'));
process.env.TASKDESK_DATA = data;
const person = (id: string) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('alice'), person('bob')] }));
const old = {
  alice: { sort: 'folders', folders: ['Launch', 'Steuer 2026'], taskFolders: { t1: 'Launch', t2: 'Steuer 2026', t3: 'Launch' } },
  bob: { sort: 'folders', folders: ['Launch'], taskFolders: { t9: 'Launch' } },
};
for (const [who, sidebar] of Object.entries(old)) {
  fs.mkdirSync(path.join(data, 'people', who), { recursive: true });
  fs.writeFileSync(path.join(data, 'people', who, 'settings.json'), JSON.stringify({ name: who, sidebar, keepAwake: false }));
}
const { getSettings, saveSettings } = await import('./settings.ts');
after(() => fs.rmSync(data, { recursive: true, force: true }));
const fileOf = (who: string) => JSON.parse(fs.readFileSync(path.join(data, 'people', who, 'settings.json'), 'utf8')) as Record<string, unknown>;

test('each person’s folders read as projects, with the same chats in them', () => {
  const a = getSettings('alice').sidebar;
  assert.deepEqual(a.projects.map((p) => p.name), ['Launch', 'Steuer 2026']);
  const launch = a.projects[0].id;
  assert.deepEqual(a.taskProjects, { t1: launch, t2: a.projects[1].id, t3: launch });
  assert.equal(a.sort, 'folders');
  // Bob's own, not Alice's.
  assert.deepEqual(Object.keys(getSettings('bob').sidebar.taskProjects), ['t9']);
});

test('the first save keeps the old sidebar; saving again and reading again changes nothing', () => {
  const before = getSettings('alice').sidebar;
  saveSettings({ keepAwake: true }, 'alice');
  const disk = fileOf('alice');
  assert.deepEqual(disk.sidebarFolders, old.alice);
  assert.deepEqual(disk.sidebar, before);
  saveSettings({ keepAwake: false }, 'alice');
  const again = fileOf('alice');
  assert.deepEqual(again.sidebarFolders, old.alice);
  assert.deepEqual(again.sidebar, before);
  // Bob's file is untouched by Alice's saves.
  assert.deepEqual(fileOf('bob').sidebar, old.bob);
  assert.equal(fileOf('bob').sidebarFolders, undefined);
});

test('the ids made from the old folders are the same wherever they are read', async () => {
  const { sidebarOf } = await import('../web/sidesort.ts');
  assert.deepEqual(sidebarOf(old.alice), getSettings('alice').sidebar);
  assert.deepEqual(sidebarOf(old.bob).projects[0].id, sidebarOf(old.alice).projects[0].id);
});
