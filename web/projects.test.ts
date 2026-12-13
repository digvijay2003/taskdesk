import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NO_PROJECT, projectChatSplit, projectSections, type ProjectsInfo } from './projects.ts';
import { NO_FOLDER } from './sidesort.ts';

type Cases = {
  sections: { name: string; chats: { id: string; sideOf?: string }[]; info: ProjectsInfo | null; folded: string[]; showEmpty: boolean; expect: unknown }[];
  split: { name: string; chats: { id: string; status: string; updatedAt: number }[]; expect: { active: string[]; archived: string[] } }[];
};
const cases = JSON.parse(readFileSync(new URL('./projects.cases.json', import.meta.url), 'utf8')) as Cases;

for (const c of cases.sections) {
  test(`sections: ${c.name}`, () => assert.deepEqual(projectSections(c.chats, c.info, c.folded, c.showEmpty), c.expect));
}
for (const c of cases.split) {
  test(`split: ${c.name}`, () => {
    const r = projectChatSplit(c.chats);
    assert.deepEqual({ active: r.active.map((x) => x.id), archived: r.archived.map((x) => x.id) }, c.expect);
  });
}

test('the phones and the desktop name the chats in no project the same', () => assert.equal(NO_PROJECT, NO_FOLDER));
