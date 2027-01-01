import { type Repeat } from './repeat.ts';

// A start can fail (or be undone) long after the next New task has opened.
// `id`: the task id of a start whose answer got lost (or that a reload cut off): Start again sends the same id, so a
// task that did start is not started twice (#2973, #2976; routes/tasks.ts: "the same id again is the same request").
// `files`: its uploaded files (useAttachments' `restore`), so the "[image #n]" in the text still has its file.
// `repeat`: the chosen schedule, so retrying a refused start does not silently run just once.
export type DraftFile = { path: string; image: boolean; name?: string; size?: number };
/** Automatic: Dreamshift picks the folder from the chat, or makes a new one. A draft keeps no folder for it. */
export const AUTO_FOLDER = 'auto';
export const NEW_DRAFT_FILES = 'files:new';
export type Draft = { text: string; project: string | null; folder?: string; place?: string; files?: DraftFile[]; repeat?: Repeat; error?: string; id?: string };

// pagehide cannot wait for a batch of uploads. Keep the completed files in their original order
// even while another upload is pending. A normal failure can still wait for the whole batch.
export function startFiles(uploads: Promise<DraftFile | null>[]) {
  const done: (DraftFile | null)[] = [];
  const uploaded = () => done.filter((file): file is DraftFile => !!file);
  const settled = Promise.all(uploads.map(async (upload, i) => {
    done[i] = await upload;
  })).then(uploaded);
  return { uploaded, settled };
}

export type PendingStart = {
  project?: string;
  folder?: string;
  place?: string;
  repeat?: Repeat;
  files?: ReturnType<typeof startFiles>;
};

/** A start's text back under New task (it failed, was taken back with Z, or the page went while it was on its way), with
 *  what came with it: the project, place and repeat of the start, the folder picked, the files uploaded, the error and the id
 *  (Start again sends the same id, #2973). */
export function startDraft(text: string, { project, place, repeat }: PendingStart, more: { folder?: string; files?: DraftFile[]; error?: string; id?: string } = {}): Draft {
  const { folder, files, error, id } = more;
  return { text, project: project ?? null, folder, ...(place ? { place } : {}), ...(files?.length ? { files } : {}), ...(repeat ? { repeat } : {}), ...(error ? { error } : {}), ...(id ? { id } : {}) };
}

/** The place a start keeps when it comes back under New task (Undo, a failed start): the one it started on, incognito
 *  none. The reopened draft holds it as its own pick (draftPlace). One rule on every app: web/draftplace.cases.json
 *  `undo` (iPhone DraftPlace.undo, Android NewTaskRules.undoPlace). */
export function undoPlace(place: string | null | undefined, incognito: boolean | undefined): string | undefined {
  return incognito || !place ? undefined : place;
}

/** A start still on its way when the page goes: its uploaded files so far, under its id. */
export function interruptedStart(id: string, text: string, start: PendingStart): Draft {
  return startDraft(text, start, { id, folder: start.folder, files: start.files?.uploaded() });
}

// Keep edits in this tab if the browser blocks storage or runs out of space.
const unsaved = new Map<string, string | null>();
export const read = (k: string) => {
  if (unsaved.has(k)) return unsaved.get(k) ?? null;
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
export const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
    unsaved.delete(k);
  } catch {
    unsaved.set(k, v);
  }
};
// Check the stored shape, not cron validity: even a refused cron must come back so the person can correct it.
function storedRepeat(value: unknown): Repeat | undefined {
  if (!value || typeof value !== 'object') return;
  const { kind, time, weekday, date, cron } = value as Partial<Repeat>;
  if (kind !== 'day' && kind !== 'weekday' && kind !== 'week' && kind !== 'month' && kind !== 'cron') return;
  if (typeof time !== 'string' || typeof cron !== 'string' || typeof weekday !== 'number' ||
      !Number.isInteger(weekday) || weekday < 0 || weekday > 6 || typeof date !== 'number' ||
      !Number.isInteger(date) || date < 1 || date > 28) return;
  return { kind, time, weekday, date, cron };
}

export const saveDraft = (text = '', project: string | null = null, folder?: string, id?: string, repeat?: Repeat, place?: string, hasFiles = false) => {
  const kept = !!text || hasFiles;
  write('new-draft', text || null);
  write('new-draft:project', kept ? project : null);
  write('new-draft:folder', kept && folder ? folder : null);
  write('new-draft:place', kept && place ? place : null);
  write('new-draft:id', kept && id ? id : null);
  write('new-draft:repeat', kept && repeat && repeat.kind !== 'off' ? JSON.stringify(repeat) : null);
};

/** The id a start whose answer may have been lost keeps (`id`, #2973): only while the words are unchanged. Changed
 *  words are a new request and get a new id at Start. */
export function keptId(took: { text: string; id?: string }, text: string): string | undefined {
  return took.id && text.trim() === took.text.trim() ? took.id : undefined;
}

/** What New chat keeps as its draft (saved on every change, so it is what waits when New chat closes without Start):
 *  a blank box with no files keeps nothing; else the words, the folder the person picked (not Automatic, none while Developer is off
 *  or incognito), the place the person picked (never the one New chat worked out, none incognito) and `keptId`; never
 *  the failed start's error. The web keeps the words as typed; the phones trim them. One rule on every app:
 *  web/draftback.cases.json (iPhone WaitingDraft.back, Android NewTaskRules.back). */
export function backDraft(took: { text: string; id?: string }, box: { text: string; folder: string; place?: string | null; incognito: boolean; developer: boolean; hasFiles?: boolean }): { text: string; folder?: string; place?: string; id?: string } | null {
  if (!box.text.trim() && !box.hasFiles) return null;
  const folder = !box.incognito && box.developer && box.folder !== AUTO_FOLDER ? box.folder : undefined;
  const place = !box.incognito && box.place ? box.place : undefined;
  const id = keptId(took, box.text);
  return { text: box.text, ...(folder ? { folder } : {}), ...(place ? { place } : {}), ...(id ? { id } : {}) };
}

/** Where a New chat runs: the draft's place, else the last chat's, while it is in the list; while the list is not
 *  loaded (or empty) the draft's own; else the default place, else the first. `null`: none (the caller's default).
 *  One rule on every app: web/draftplace.cases.json (iPhone DraftPlace.pick, Android NewTaskRules.place). */
export function draftPlace(picked: string | null | undefined, last: string | null | undefined, places: { id: string; default?: boolean }[] | null | undefined): string | null {
  if (!places?.length) return picked ?? null;
  const found = places.find((p) => p.id === (picked ?? last));
  return found?.id ?? places.find((p) => p.default)?.id ?? places[0].id;
}

// The active composer keeps uploads in the same storage shape as reply boxes (Attach.tsx).
function fileDetails(file: { name?: unknown; size?: unknown }): Pick<DraftFile, 'name' | 'size'> {
  return { ...(typeof file.name === 'string' ? { name: file.name } : {}), ...(typeof file.size === 'number' && file.size >= 0 ? { size: file.size } : {}) };
}

function savedFiles(): DraftFile[] {
  try {
    const rows = JSON.parse(read(NEW_DRAFT_FILES) ?? '[]') as { upload?: { path?: string }; image?: boolean; name?: unknown; size?: unknown }[];
    return rows.flatMap((f) => typeof f?.upload?.path === 'string' ? [{ path: f.upload.path, image: !!f.image, ...fileDetails(f) }] : []);
  } catch {
    return [];
  }
}

function savedDraft(): Draft | null {
  const text = read('new-draft') ?? '';
  const files = savedFiles();
  if (!text && !files.length) return null;
  const folder = read('new-draft:folder');
  const place = read('new-draft:place');
  const id = read('new-draft:id');
  let repeat: Repeat | undefined;
  try {
    repeat = storedRepeat(JSON.parse(read('new-draft:repeat') ?? 'null'));
  } catch {
    // An older or damaged storage entry must not lose the rest of the draft.
  }
  return { text, project: read('new-draft:project'), ...(folder ? { folder } : {}), ...(place ? { place } : {}), ...(id ? { id } : {}), ...(repeat ? { repeat } : {}), ...(files.length ? { files } : {}) };
}

/** One rule on every app: web/draftopen.cases.json (iPhone WaitingDraft.take, Android NewTaskRules.take).
 *  The saved composer is first in the waiting list. A project opens only its own drafts; without a project,
 *  take the first draft with its own project. Park the saved composer if it belongs elsewhere. */
export function chooseDraft(saved: Draft | null, waiting: Draft[], project: string | null) {
  if (saved && (project === null || saved.project === project)) return { draft: saved, parked: null, taken: null };
  const taken = waiting.find((d) => project === null || d.project === project) ?? null;
  return { draft: taken ?? { text: '', project }, parked: saved, taken };
}

// Choose once, on opening. A late failure never changes the text, selection or project under the cursor.
export function openDraft(waiting: Draft[], project: string | null = null) {
  return chooseDraft(savedDraft(), waiting, project);
}

/** A project shortcut may move a blank composer, not a draft with words or files. */
export function canMoveDraft(text: string, fileCount: number): boolean {
  return !text.trim() && fileCount === 0;
}

const key = 'new-draft:waiting';

export function readWaiting(): Draft[] {
  try {
    const rows = JSON.parse(read(key) ?? '[]');
    return rows
      .filter((d: Draft) => d && typeof d.text === 'string' && (d.text || d.files?.length) && (d.project === null || typeof d.project === 'string'))
      .map(({ text, project, folder, place, files, id, repeat }: Draft) => {
        const kept = Array.isArray(files) ? files.filter((f) => f && typeof f.path === 'string').map((f) => ({ path: f.path, image: !!f.image, ...fileDetails(f) })) : [];
        const schedule = storedRepeat(repeat);
        return { text, project, ...(schedule ? { repeat: schedule } : {}), ...(typeof folder === 'string' && folder && { folder }), ...(typeof place === 'string' && place && { place }), ...(kept.length ? { files: kept } : {}), ...(typeof id === 'string' && id ? { id } : {}) };
      }).filter((d: Draft) => d.text || d.files?.length);
  } catch {
    return [];
  }
}

export function saveWaiting(drafts: Draft[]) {
  // Only persist the draft, never the service's error.
  write(key, drafts.length ? JSON.stringify(drafts, ['text', 'project', 'folder', 'place', 'files', 'path', 'image', 'name', 'size', 'id', 'repeat', 'kind', 'time', 'weekday', 'date', 'cron']) : null);
}

/** A start the page left before it went through (a reload while it waited for uploads or its answer): its text waits
 *  under New task with its id, once (#2976). Never under the reply box of a task that may never exist. */
export function rescueStart(drafts: Draft[], d: Draft): Draft[] {
  // A repeated pagehide has the same start id. Different starts may have identical prompts.
  if (!d.text.trim() || drafts.some((x) => d.id ? x.id === d.id : !x.id && x.text.trim() === d.text.trim() && x.project === d.project)) return drafts;
  return [...drafts, d];
}

/** Drafts whose task started after all (its answer was lost, it shows in the list now): they wait no more. */
export function notStarted(drafts: Draft[], started: (id: string) => boolean): Draft[] {
  const left = drafts.filter((d) => !d.id || !started(d.id));
  return left.length === drafts.length ? drafts : left;
}

// The error a failed start left on its draft, as shown now. The offline refusal (api.ts viewOnlyText) is about the
// connection, not the draft: it shows only while the app is still view only and goes once Dreamshift is reachable again.
export function shownError(error: string | null | undefined, viewOnly: boolean, offlineText: string, folderChecked = false): string | null {
  if (!error) return null;
  if (error === offlineText && !viewOnly) return null;
  // The picker now shows the current branch or "Folder not found" beside the selection.
  if (folderChecked && error === 'This folder does not exist.') return null;
  return error;
}
