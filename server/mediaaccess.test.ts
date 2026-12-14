// Who may see a media file on a shared server (routes/media.ts mayView): only what the file's owner (or their agent)
// showed in a task the person may read. Text another person can put into an event (a to-do, an activity row's task
// title, a tool call) unlocks nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mediaaccess-'));
const people = fs.mkdtempSync(path.join(os.tmpdir(), 'td-mediaaccess-home-'));
process.env.TASKDESK_DATA = data;
process.env.TASKDESK_PEOPLE_HOME = people;
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port: 7400 }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));

const { reloadPeople } = await import('./people.ts');
reloadPeople();
const store = await import('./store.ts');
const { mayView, mediaSpans } = await import('./routes/media.ts');

const ann = { person: 'ann', actor: { kind: 'person' as const, person: 'ann' } };
const shots = path.join(people, 'td-bob', 'ui-walkthroughs');
fs.mkdirSync(shots, { recursive: true });
const file = (name: string) => {
  const f = path.join(shots, name);
  fs.writeFileSync(f, 'png');
  return fs.realpathSync(f);
};
const bobTask = () => store.createTask({ prompt: 'p', cwd: path.join(people, 'td-bob'), model: 'opus', owner: 'bob', createdBy: { kind: 'person', person: 'bob' } });

test('a to-do, an activity row or a tool call that names the file shares nothing', () => {
  const t = bobTask();
  const f = file('todo.png');
  store.addEvent(t.id, { kind: 'done', summary: 'Done.', links: [], todos: [{ text: 'x' }] } as never);
  const done = store.getEvents(t.id).find((e) => e.kind === 'done')!;
  // A teammate edits a to-do's text (a patch of the done card).
  store.patchEvent(t.id, done.id, { todos: [{ text: f }] });
  store.addEvent(t.id, { kind: 'activity', act: 'reply', text: 'Message from the agent of', ref: { id: 'x', title: f } } as never);
  store.addEvent(t.id, { kind: 'tool', name: 'Read', summary: f, input: f } as never);
  assert.equal(mayView(ann, { file: f }), false);
});

test('the owner\'s card media and the agent\'s text share the file; a patch that adds card media is seen at once', () => {
  const t = bobTask();
  const f1 = file('card.png');
  const f2 = file('later.png');
  const f3 = file('said.png');
  store.addEvent(t.id, { kind: 'ask', question: 'Look', options: [], links: [], commands: [], media: [f1] } as never);
  assert.equal(mayView(ann, { file: f1 }), true);
  assert.equal(mayView(ann, { file: f2 }), false);
  const ask = store.getEvents(t.id).find((e) => e.kind === 'ask')!;
  store.patchEvent(t.id, ask.id, { media: [f1, f2] });
  assert.equal(mayView(ann, { file: f2 }), true);
  store.addEvent(t.id, { kind: 'assistant', text: `The shot is at ${f3}.` } as never);
  assert.equal(mayView(ann, { file: f3 }), true);
});

test('mediaSpans extracts media paths and finishes in linear time on 50,000 slashes', () => {
  assert.deepEqual(mediaSpans(JSON.stringify('see /a/b.png and /c/d.JPG, not /e/f.png.bak')), ['/a/b.png', '/c/d.JPG']);
  assert.deepEqual(mediaSpans(JSON.stringify('I/O, see /a/b.png\n/c/d.webp')), ['/O, see /a/b.png', '/c/d.webp']);
  const t0 = performance.now();
  assert.deepEqual(mediaSpans(JSON.stringify('/'.repeat(50_000))), []);
  assert.ok(performance.now() - t0 < 50, 'should finish in <50 ms');
});
