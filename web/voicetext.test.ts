// Dictation into a box (voicetext.ts): where the text goes, and Send while it is still being written down.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
// The service: POST /api/voice gives an id; GET /api/voice/<id>/text gives the text once `ready` is called.
let ready: (text: string) => void = () => {};
let textReady = new Promise<string>((ok) => (ready = ok));
(globalThis as { fetch?: unknown }).fetch = async (url: string, init?: { method?: string }) => {
  const json = (v: unknown) => ({ ok: true, status: 200, json: async () => v });
  if (url.startsWith('/api/voice?') && init?.method === 'POST') return json({ id: 'rec-1', seconds: 2 });
  if (url === '/api/voice/rec-1/text') return json({ state: 'done', text: await textReady });
  throw new Error(`unexpected ${url}`);
};

const v = await import('./voicetext.ts');
const recording = { wav: new Blob([new Uint8Array(44)]), seconds: 2, heard: true } as never;
const tick = () => new Promise((r) => setTimeout(r, 0));

test('insertAt puts the text at the cursor with spaces where needed', () => {
  assert.deepEqual(v.insertAt('', 0, ' Hallo '), { text: 'Hallo', caret: 5 });
  assert.deepEqual(v.insertAt('Bitte prüfen', 5, 'den Deploy'), { text: 'Bitte den Deploy prüfen', caret: 16 });
  assert.deepEqual(v.insertAt('Ende.', 99, 'Weiter'), { text: 'Ende. Weiter', caret: 12 });
  assert.deepEqual(v.insertAt('a ', 2, 'b'), { text: 'a b', caret: 3 });
  assert.deepEqual(v.insertAt('x', 1, '  '), { text: 'x', caret: 1 });
  assert.equal(v.appendSaid('', ' a '), 'a');
  assert.equal(v.appendSaid('Hi \n', 'du'), 'Hi du');
  assert.equal(v.joinSaid(' typed ', ' said '), 'typed\n\nsaid');
  assert.equal(v.joinSaid('', 'said'), 'said');
});

test('a text that is ready goes into the open box, else into its saved draft', async () => {
  v._reset();
  const got: string[] = [];
  const close = v.showBox('t1', (s) => got.push(s));
  v.dictate('t1', recording);
  assert.equal(v.working('t1'), 1);
  ready('Erster Satz.');
  for (let i = 0; i < 20 && v.working('t1'); i++) await tick();
  assert.deepEqual(got, ['Erster Satz.']);
  assert.equal(v.working('t1'), 0);
  // The box was left (another task open): the next text waits in the task's draft.
  close();
  textReady = new Promise<string>((ok) => (ready = ok));
  store.set('draft:t1', 'Schon getippt');
  v.dictate('t1', recording);
  ready('Zweiter Satz.');
  for (let i = 0; i < 20 && v.working('t1'); i++) await tick();
  assert.equal(store.get('draft:t1'), 'Schon getippt Zweiter Satz.');
  assert.deepEqual(got, ['Erster Satz.']);
});

test('Send while it is written down takes the recording; its text then goes nowhere else', async () => {
  v._reset();
  textReady = new Promise<string>((ok) => (ready = ok));
  const got: string[] = [];
  v.showBox('t2', (s) => got.push(s));
  assert.equal(v.takeWorking('t2'), null);
  v.dictate('t2', recording);
  const take = v.takeWorking('t2');
  assert.ok(take);
  assert.equal(v.working('t2'), 0);
  assert.equal(await take.rec, 'rec-1');
  ready('Gesendet.');
  assert.equal(await take.text(), 'Gesendet.');
  await tick();
  assert.deepEqual(got, []);
});

test('previewOf keeps the live grey preview until the final text replaces it, or it is dropped/sent', async () => {
  v._reset();
  textReady = new Promise<string>((ok) => (ready = ok));
  const got: string[] = [];
  v.showBox('t4', (s) => got.push(s));
  v.dictate('t4', { wav: new Blob([new Uint8Array(44)]), seconds: 2, heard: true, live: '  Hallo Welt  ' } as never);
  assert.equal(v.previewOf('t4'), 'Hallo Welt');
  ready('Hallo, Welt!');
  for (let i = 0; i < 20 && v.working('t4'); i++) await tick();
  assert.equal(v.previewOf('t4'), '');
  assert.deepEqual(got, ['Hallo, Welt!']);

  // Drop clears the preview immediately.
  textReady = new Promise<string>((ok) => (ready = ok));
  v.dictate('t4', { wav: new Blob([new Uint8Array(44)]), seconds: 1.5, heard: true, live: 'Zweiter Test' } as never);
  assert.equal(v.previewOf('t4'), 'Zweiter Test');
  v.dropWorking('t4');
  assert.equal(v.previewOf('t4'), '');
});

test('a failed transcription shows in the box until the next recording', async () => {
  v._reset();
  (globalThis as { fetch?: unknown }).fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: 'Speech to text is not set up on this Taskdesk.' }) });
  v.dictate('t3', recording);
  for (let i = 0; i < 20 && v.working('t3'); i++) await tick();
  assert.equal(v.errorOf('t3'), 'Speech to text is not set up on this Taskdesk.');
  v.clearError('t3');
  assert.equal(v.errorOf('t3'), null);
});

test("fitQuery: box text for the URL stays under 4 KB encoded, keeping the part next to the cursor", async () => {
  const { fitQuery } = await import("./api.ts");
  const cyr = "Привет ".repeat(250);
  const before = fitQuery(cyr + "КОНЕЦ", "end");
  assert.ok(encodeURIComponent(before).length <= 4000);
  assert.ok(before.endsWith("КОНЕЦ"));
  const after = fitQuery("НАЧАЛО" + cyr, "start");
  assert.ok(after.startsWith("НАЧАЛО"));
  assert.equal(fitQuery("short", "end"), "short");
});
