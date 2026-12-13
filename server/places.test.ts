// A new place's id comes from its name: names in any script get their own id, accents stay part of the word, and the
// same name is still refused as taken.
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-places-'));
const data = path.join(dir, 'data');
const file = path.join(data, 'places.json');
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_PRIVATE = '0';
after(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => fs.rmSync(file, { force: true }));

const { getPlace, listPlaces, MAC, PlacesStoreError, removePlace, savePlace } = await import('./places.ts');

const add = (name: string, n: number) => savePlace({ name, ssh: `user@192.0.2.${n}` });

test('names without Latin letters each get their own id', () => {
  const ids = ['Сервер', 'Офис', '東京', 'サーバー', 'Γραφείο', 'অফিস'].map((name, i) => add(name, i + 10).id);
  for (const id of ids) assert.match(id, /^place-[0-9a-f]{8}$/);
  assert.equal(new Set(ids).size, ids.length, ids.join(' '));
  assert.deepEqual(listPlaces().filter((p) => p.id !== 'mac').map((p) => p.name), ['Сервер', 'Офис', '東京', 'サーバー', 'Γραφείο', 'অফিস']);
});

test('the same name is still taken, in any script', () => {
  add('Сервер', 10);
  assert.throws(() => add('Сервер', 11), /already there/);
  add('Build box', 12);
  assert.throws(() => add('build box', 13), /already there/);
});

test('accents stay part of the word; plain names keep their id', () => {
  assert.equal(add('Büro Server', 10).id, 'buro-server');
  assert.equal(add('Straße 5', 11).id, 'strasse-5');
  assert.equal(add('Linux box (home)', 12).id, 'linux-box-home');
  assert.equal(add('A very long name for a build machine in the office', 13).id, 'a-very-long-name-for-a-build-m');
});

test('saving creates the places file, and adding and editing a second place preserve the first', () => {
  assert.equal(fs.existsSync(file), false);
  const first = add('First', 10);
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(read(), [first]);

  const second = add('Second', 11);
  assert.deepEqual(read(), [first, second]);
  const edited = savePlace({ ...second, name: 'Edited second', ssh: 'user@192.0.2.12' });
  assert.equal(edited.id, second.id);
  assert.deepEqual(read(), [first, edited]);

  removePlace(edited.id);
  assert.deepEqual(read(), [first]);
});

test('removing a place from a missing file leaves it missing', () => {
  removePlace('missing');
  assert.equal(fs.existsSync(file), false);
});

for (const [description, text] of [
  ['invalid JSON', ' [\n  {"id":"first"}\n'],
  ['a non-array JSON value', ' {"places": []}\r\n'],
]) {
  test(`mutations preserve the exact bytes of places.json containing ${description}`, () => {
    const original = Buffer.from(text);
    fs.writeFileSync(file, original);

    assert.throws(() => add('Second', 11), PlacesStoreError);
    assert.deepEqual(fs.readFileSync(file), original);
    assert.throws(() => removePlace('first'), PlacesStoreError);
    assert.deepEqual(fs.readFileSync(file), original);

    assert.deepEqual(listPlaces(), [MAC]);
    assert.equal(getPlace('first'), MAC);
  });
}

test('transient EIO reads leave existing places intact during save and removal', (t) => {
  const first = add('First', 10);
  const second = add('Second', 11);
  const original = fs.readFileSync(file);
  const read = fs.readFileSync;
  const failure = Object.assign(new Error('simulated read failure'), { code: 'EIO' });
  let failNextRead = false;
  t.mock.method(fs, 'readFileSync', (target: fs.PathOrFileDescriptor, options?: Parameters<typeof read>[1]) => {
    if (target === file && failNextRead) {
      failNextRead = false;
      throw failure;
    }
    return options === undefined ? read(target) : read(target, options);
  });

  for (const mutate of [() => add('Third', 12), () => removePlace(first.id)]) {
    failNextRead = true;
    assert.throws(mutate, { name: 'PlacesStoreError', cause: failure });
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual(listPlaces(), [MAC, first, second]);
  }
});

test('a failed atomic rename preserves the existing file and cleans up the temporary file', (t) => {
  const first = add('First', 10);
  const original = fs.readFileSync(file);
  const contents = fs.readdirSync(data);
  const failure = Object.assign(new Error('simulated rename failure'), { code: 'EIO' });
  const rename = t.mock.method(fs, 'renameSync', () => { throw failure; });

  for (const mutate of [() => add('Second', 11), () => removePlace(first.id)]) {
    assert.throws(mutate, { name: 'PlacesStoreError', cause: failure });
    assert.deepEqual(fs.readFileSync(file), original);
    assert.deepEqual(fs.readdirSync(data), contents);
  }
  assert.equal(rename.mock.callCount(), 2);
});

test('the Places routes return 500 on store errors and preserve the file and default place', async () => {
  const { LOCAL_CTX } = await import('./ctx.ts');
  const { Router } = await import('./routes/router.ts');
  const { register } = await import('./routes/places.ts');
  const { getSettings, saveSettings } = await import('./settings.ts');
  const router = new Router();
  register(router);

  async function post(pathname: string, body: object = {}) {
    const req = Object.assign(Readable.from([JSON.stringify(body)]), { method: 'POST' }) as IncomingMessage;
    let status = 0;
    const res = { writeHead: (code: number) => { status = code; }, end: () => {} } as unknown as ServerResponse;
    await router.handle(LOCAL_CTX, req, res, new URL(pathname, 'http://localhost'));
    return status;
  }

  const first = add('First', 10);
  saveSettings({ place: first.id });
  const original = Buffer.from(' [\n  {"id":"first"}\n');
  fs.writeFileSync(file, original);

  assert.equal(await post('/api/places', { name: 'Second', ssh: 'user@192.0.2.11' }), 500);
  assert.deepEqual(fs.readFileSync(file), original);
  assert.equal(await post(`/api/places/${first.id}/remove`), 500);
  assert.deepEqual(fs.readFileSync(file), original);
  assert.equal(getSettings().place, first.id);

  assert.equal(await post('/api/places', { name: 'Missing host' }), 400);
  assert.deepEqual(fs.readFileSync(file), original);
});
