import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { type Draft, NEW_DRAFT_FILES, backDraft, canMoveDraft, chooseDraft, write, draftPlace, undoPlace, interruptedStart, notStarted, startDraft, openDraft, readWaiting, rescueStart, startFiles, saveDraft, saveWaiting, shownError } from './newdraft.ts';
import { onViewOnly, setViewOnly, viewOnlyText } from './api.ts';

const VIEW_ONLY = viewOnlyText();

const opened = (waiting: Draft[], project: string | null = null) => openDraft(waiting, project).draft;

test('a failed start waits across a reopen and further edits to another draft', () => {
  saveDraft('Write the release notes', 'Docs');
  saveWaiting([{ text: 'Check the totals', project: 'Reports', error: 'Offline' }]);
  assert.deepEqual(opened(readWaiting()), { text: 'Write the release notes', project: 'Docs' });
  saveDraft('Write the release notes for Friday', 'Docs');
  assert.equal(opened(readWaiting()).text, 'Write the release notes for Friday');
  saveDraft();
  assert.deepEqual(opened(readWaiting()), { text: 'Check the totals', project: 'Reports' });
});

test('a failed start keeps its own folder without changing a newer draft (#2736)', () => {
  const failed = { text: 'Check the latest commit', project: null, folder: '~/maintenance' };
  saveWaiting([{ ...failed, error: 'This folder does not exist.' }]);
  saveDraft('Write release notes', null, '~/docs');
  assert.deepEqual(opened(readWaiting()), { text: 'Write release notes', project: null, folder: '~/docs' });

  saveDraft();
  const recovered = opened(readWaiting());
  assert.deepEqual(recovered, failed);
  saveWaiting([]);
  saveDraft(recovered.text, recovered.project, recovered.folder);
  assert.deepEqual(opened([]), failed);
  saveDraft();
  assert.deepEqual(opened([]), { text: '', project: null });
});

test('an unfinished or interrupted draft keeps the computer selected for it', () => {
  const draft = { text: 'Check the build', project: null, folder: '~/app', place: 'build-box' };
  saveDraft(draft.text, draft.project, draft.folder, undefined, undefined, draft.place);
  assert.deepEqual(opened([]), draft);

  saveDraft();
  const waiting = interruptedStart('abcd1234', draft.text, { folder: draft.folder, place: draft.place });
  saveWaiting([waiting]);
  assert.deepEqual(opened(readWaiting()), { ...draft, id: 'abcd1234' });
  saveWaiting([]);
  assert.deepEqual(opened([]), { text: '', project: null });
});

test('checking a recovered folder replaces only the stale folder error', () => {
  const missing = 'This folder does not exist.';
  assert.equal(shownError(missing, false, VIEW_ONLY, false), missing);
  assert.equal(shownError(missing, false, VIEW_ONLY, true), null);
  const model = 'Pick a model for Test first.';
  assert.equal(shownError(model, false, VIEW_ONLY, true), model);
});

test('the offline refusal under New task shows only while the app is view only (#3019)', () => {
  assert.equal(shownError(VIEW_ONLY, true, VIEW_ONLY), VIEW_ONLY);
  assert.equal(shownError(VIEW_ONLY, false, VIEW_ONLY), null);
  // Any other failure of the start stays: it is about the draft, not the connection.
  assert.equal(shownError('Folder not found', false, VIEW_ONLY), 'Folder not found');
  assert.equal(shownError(undefined, true, VIEW_ONLY), null);
});

test('view-only changes reach listeners, once per change', () => {
  const seen: boolean[] = [];
  const off = onViewOnly((v) => seen.push(v));
  setViewOnly(true);
  setViewOnly(true);
  setViewOnly(false);
  off();
  setViewOnly(true);
  setViewOnly(false);
  assert.deepEqual(seen, [true, false]);
});

test('a reload during a start keeps its text under New task with its id; a start that went through leaves it once (#2976, #2973)', () => {
  saveDraft();
  saveWaiting([]);
  // Start cleared the box; the page goes before the task was made: the text waits under New task, not as draft:<id>.
  const d = { text: 'Upload the big log', project: null, id: 'abcd1234' };
  saveWaiting(rescueStart(readWaiting(), d));
  saveWaiting(rescueStart(readWaiting(), d));
  assert.deepEqual(readWaiting(), [d]);
  assert.deepEqual(opened(readWaiting()), d);
  // Opened, its id stays with the unchanged text (Start again sends the same id).
  saveDraft(d.text, null, undefined, d.id);
  assert.equal(opened([]).id, 'abcd1234');
  // The task did start after all: it shows in the list, and its text does not wait a second time.
  assert.deepEqual(notStarted(readWaiting(), (id) => id === 'abcd1234'), []);
  saveDraft();
  saveWaiting([]);
});

// #2970 (follow-up to #2997): the New task box keeps its files across a reload, but a failed start brought back only its
// text: "[image #1]" stayed in it with no file behind it. The waiting draft now keeps the files it was started with.
test('a failed start keeps its uploaded files with the waiting draft (#2970)', () => {
  const files = [{ path: '/up/shot.png', image: true }, { path: '/up/notes.txt', image: false }];
  saveWaiting([{ text: 'Fix [image #1]', project: null, files, error: 'Offline' }]);
  assert.deepEqual(readWaiting(), [{ text: 'Fix [image #1]', project: null, files }]);
  saveWaiting([{ text: 'No files', project: null }]);
  assert.deepEqual(readWaiting(), [{ text: 'No files', project: null }]);
  saveWaiting([]);
});

test('reloading a pending start keeps the selected folder and already uploaded files', async () => {
  saveDraft();
  const image = { path: '/uploads/screen.png', image: true };
  const doc = { path: '/uploads/notes.txt', image: false };
  let finish!: (file: typeof doc) => void;
  const first = new Promise<typeof doc>((resolve) => { finish = resolve; });
  const files = startFiles([first, Promise.resolve(image), Promise.resolve(null)]);
  await Promise.resolve();
  const draft = { text: 'See [image #1]', project: null, folder: '~/repo', id: 'pending' };
  saveWaiting(rescueStart([], interruptedStart(draft.id, draft.text, { folder: draft.folder, files })));
  assert.deepEqual(opened(readWaiting()), { ...draft, files: [image] });
  finish(doc);
  assert.deepEqual(await files.settled, [doc, image]);
  assert.deepEqual(files.uploaded(), [doc, image]);
  saveWaiting([]);
});

test('reload rescues each start once even when two tasks have the same prompt and project', () => {
  const first = { text: 'Run tests', project: null, id: 'aaaa1234' };
  const second = { ...first, id: 'bbbb5678' };
  const both = rescueStart([first], second);
  assert.deepEqual(both, [first, second]);
  assert.equal(rescueStart(both, second), both);
  assert.deepEqual(notStarted(both, (id) => id === first.id), [second]);
  assert.deepEqual(rescueStart([{ text: first.text, project: null }], second).at(-1), second);
});

test('startDraft: a start back under New task keeps only what came with it', () => {
  const doc = { path: 'a.pdf', image: false };
  assert.deepEqual(startDraft('Check the totals', { project: 'Reports', repeat: undefined }, { folder: '~/work', files: [doc], error: 'Offline', id: 'abcd1234' }), { text: 'Check the totals', project: 'Reports', folder: '~/work', files: [doc], error: 'Offline', id: 'abcd1234' });
  assert.deepEqual(JSON.parse(JSON.stringify(startDraft('Run tests', {}, { files: [] }))), { text: 'Run tests', project: null });
});

test('where a New chat runs: every case of web/draftplace.cases.json (the phones run them too)', () => {
  const file = JSON.parse(readFileSync(new URL('./draftplace.cases.json', import.meta.url), 'utf8')) as { places: { id: string; default?: boolean }[]; cases: { name: string; picked: string | null; last: string | null; places?: { id: string; default?: boolean }[] | null; want: string | null }[] };
  for (const c of file.cases) assert.equal(draftPlace(c.picked, c.last, c.places === undefined ? file.places : c.places), c.want, c.name);
  // Undo gives the draft back with the place it started on (App.tsx startTask, through startDraft).
  for (const c of (file as unknown as { undo: { name: string; started: string | null; incognito: boolean; want: string | null; later: string; opens: string }[] }).undo) {
    const back = startDraft('Run tests', { place: undoPlace(c.started, c.incognito) });
    assert.equal(back.place ?? null, c.want, c.name);
    assert.equal(draftPlace(back.place, c.later, file.places), c.opens, c.name);
  }
});

test('what a draft keeps when New chat closes: every case of web/draftback.cases.json (the phones run them too)', () => {
  type Want = { text: string; folder: string | null; place: string | null; sameId: boolean } | null;
  const file = JSON.parse(readFileSync(new URL('./draftback.cases.json', import.meta.url), 'utf8')) as { took: { text: string; id: string; error: string }; cases: { name: string; box: { text: string; folder: string; place: string | null; incognito: boolean; developer: boolean }; want: Want }[] };
  assert.ok(file.cases.length > 5);
  for (const c of file.cases) {
    const kept = backDraft(file.took, c.box);
    // The web keeps the words as typed while the box is open; the phones trim them.
    const got: Want = kept && { text: kept.text.trim(), folder: kept.folder ?? null, place: kept.place ?? null, sameId: kept.id === file.took.id };
    assert.deepEqual(got, c.want, c.name);
    assert.ok(!kept || !('error' in kept), c.name);
  }
});


test('New chat opens only its own project: every case of web/draftopen.cases.json (the phones run them too)', () => {
  const file = JSON.parse(readFileSync(new URL('./draftopen.cases.json', import.meta.url), 'utf8')) as {
    cases: { name: string; project: string | null; drafts: Draft[]; take: string | null; waiting: string[] }[];
  };
  for (const c of file.cases) {
    const [saved, ...waiting] = c.drafts;
    const { draft, parked, taken } = chooseDraft(saved ?? null, waiting, c.project);
    const rest = [...(parked ? [parked] : []), ...waiting.filter((d) => d !== taken)];
    assert.deepEqual(draft, c.take === null ? { text: '', project: c.project } : c.drafts.find((d) => d.id === c.take), c.name);
    assert.deepEqual(rest.map((d) => d.id), c.waiting, c.name);
    assert.deepEqual(rest, c.drafts.filter((d) => d.id !== c.take), c.name);
  }
});

test('a saved Alpha draft waits intact when Beta opens and comes back in Alpha', () => {
  const files = [{ path: '/uploads/alpha.png', image: true, name: 'alpha.png', size: 1024 }, { path: '/uploads/alpha.txt', image: false, name: 'alpha.txt', size: 42 }];
  const repeat = { kind: 'day' as const, time: '09:00', weekday: 1, date: 1, cron: '' };
  const alpha = { text: 'Alpha draft', project: 'Alpha', folder: '~/alpha', place: 'box', id: 'a1b2c3d4', repeat, files };
  const beta = { text: 'Beta draft', project: 'Beta', id: 'b2c3d4e5' };
  try {
    saveDraft(alpha.text, alpha.project, alpha.folder, alpha.id, repeat, alpha.place);
    write(NEW_DRAFT_FILES, JSON.stringify(files.map((f) => ({ upload: { path: f.path }, image: f.image, name: f.name, size: f.size }))));
    const open = openDraft([beta], 'Beta');
    assert.deepEqual(open, { draft: beta, parked: alpha, taken: beta });
    saveWaiting([open.parked!]);
    saveDraft(beta.text, beta.project, undefined, beta.id);
    write(NEW_DRAFT_FILES, null);
    assert.deepEqual(openDraft(readWaiting(), 'Alpha'), { draft: alpha, parked: beta, taken: alpha });
  } finally {
    saveDraft();
    saveWaiting([]);
    write(NEW_DRAFT_FILES, null);
  }
});

test('a saved files-only draft still belongs to its project', () => {
  const files = [{ path: '/uploads/alpha.txt', image: false }];
  try {
    saveDraft('', 'Alpha', '~/alpha', undefined, undefined, 'box', true);
    write(NEW_DRAFT_FILES, JSON.stringify([{ upload: { path: files[0].path }, image: false }]));
    const open = openDraft([], 'Beta');
    assert.deepEqual(open.draft, { text: '', project: 'Beta' });
    assert.deepEqual(open.parked, { text: '', project: 'Alpha', folder: '~/alpha', place: 'box', files });
    saveWaiting([open.parked!]);
    saveDraft();
    write(NEW_DRAFT_FILES, null);
    assert.deepEqual(opened(readWaiting(), 'Alpha'), open.parked);
  } finally {
    saveDraft();
    saveWaiting([]);
    write(NEW_DRAFT_FILES, null);
  }
});

test('a project shortcut moves only a blank box with no files', () => {
  assert.equal(canMoveDraft('', 0), true);
  assert.equal(canMoveDraft('  \n', 0), true);
  assert.equal(canMoveDraft('Keep this draft', 0), false);
  assert.equal(canMoveDraft('', 1), false);
  assert.equal(canMoveDraft('Keep this draft', 1), false);
});
