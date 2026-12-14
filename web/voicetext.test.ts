// Dictation into a box (voicetext.ts): where the text goes, and Send while it is still being written down.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';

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
const recording = { wav: new Blob([new Uint8Array(44)]), seconds: 2, heard: true };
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

// Start each recording immediately and choose when its transcription finishes.
const { api } = await import('./api.ts');
function dictations(t: TestContext) {
  v._reset();
  store.clear();
  let id = 0;
  const replies: Promise<string>[] = [];
  t.mock.method(api, 'voice', async () => ({ id: String(id++), seconds: recording.seconds }));
  t.mock.method(api, 'voiceText', async (id: string) => ({ state: 'done', text: await replies[Number(id)] }));
  return (box: string, live = '') => {
    let finish!: (text: string | Error) => void;
    replies.push(new Promise<string>((resolve, reject) => {
      finish = (s) => s instanceof Error ? reject(s) : resolve(s);
    }));
    v.dictate(box, { ...recording, live });
    return (text: string | Error) => {
      finish(text);
      return setImmediate(); // Let the transcription's promise callbacks run before the next action.
    };
  };
}

test('a correction that finishes first goes after the original words, in one cursor insertion', async (t) => {
  const record = dictations(t);
  const got: string[] = [];
  v.showBox('new', (s) => got.push(s));
  const first = record('new', 'Monday');
  const next = record('new', 'Tuesday');
  await next('Actually, use Tuesday.');
  assert.deepEqual(got, []);
  assert.equal(v.previewOf('new'), 'Monday Tuesday');
  await first('Schedule it for Monday.');
  assert.deepEqual(got, ['Schedule it for Monday. Actually, use Tuesday.']);
  assert.equal(v.working('new'), 0);
});

test('Send takes the whole pending dictation, including a later part that is already ready', async (t) => {
  const record = dictations(t);
  const first = record('send');
  const next = record('send');
  await next('two');
  const take = v.takeWorking('send');
  assert.ok(take);
  assert.equal(await take.rec, null);
  assert.equal(take.seconds, 4);
  assert.equal(v.takeWorking('send'), null);
  await first('one');
  assert.equal(await take.text(), 'one two');
  assert.equal(store.has('draft:send'), false);
});

test('Drop releases the box and a late result cannot change the next draft', async (t) => {
  const record = dictations(t);
  const first = record('drop');
  const last = record('drop');
  await last('old');
  v.dropWorking('drop');
  const fresh = record('drop');
  await first(new Error('discarded'));
  assert.equal(v.errorOf('drop'), null);
  assert.equal(v.working('drop'), 1);
  await fresh('new');
  assert.equal(store.get('draft:drop'), 'new');
});

test('failed and empty recordings let the next words through', async (t) => {
  const record = dictations(t);
  const first = record('gap');
  const empty = record('gap');
  const last = record('gap');
  await last('kept');
  await first(new Error('no speech'));
  assert.equal(store.has('draft:gap'), false);
  await empty('  ');
  assert.equal(store.get('draft:gap'), 'kept');
  assert.equal(v.errorOf('gap'), 'no speech');
  assert.equal(v.working('gap'), 0);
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

test("fitQuery: a long text with emoji is cut between emoji, not through one", async () => {
  const { fitQuery } = await import("./api.ts");
  for (const text of ["Hi " + "😀".repeat(600) + " see you", "x" + "👍🏽".repeat(400)]) {
    for (const keep of ["start", "end"] as const) {
      const t = fitQuery(text, keep);
      assert.ok(t && encodeURIComponent(t).length <= 4000, `${keep}: ${t.length}`);
    }
  }
});
