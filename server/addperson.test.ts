import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkNewPerson, freeId, idFromName, parseAddStatus } from './addperson.ts';

const people = [{ id: 'tim', name: 'Tim', logins: ['tim@example.com'] }, { id: 'ana', name: 'Ana', logins: ['ana@example.com'] }];

test('idFromName: ASCII id from a name', () => {
  assert.equal(idFromName('Ana Weber'), 'ana-weber');
  assert.equal(idFromName('Jürgen Groß'), 'jurgen-gross');
  assert.equal(idFromName('  42 Tim!! '), 'tim');
  assert.equal(idFromName('李雷'), '');
  assert.equal(idFromName('A'.repeat(60)).length, 24);
});

test('idFromName: letters that do not split into a base letter and a mark are spelled, not dropped', () => {
  assert.equal(idFromName('Furkan Akıncı'), 'furkan-akinci');
  assert.equal(idFromName('Işıl Yılmaz'), 'isil-yilmaz');
  assert.equal(idFromName('Søren Kierkegaard'), 'soren-kierkegaard');
  assert.equal(idFromName('Łukasz Michał'), 'lukasz-michal');
  assert.equal(idFromName('Đorđe Petrović'), 'dorde-petrovic');
  assert.equal(idFromName('Ærø Olsen'), 'aero-olsen');
  assert.equal(idFromName('Þóra Guðmundsdóttir'), 'thora-gudmundsdottir');
});

test('freeId: numbers a taken or reserved id', () => {
  assert.equal(freeId('bob', ['tim']), 'bob');
  assert.equal(freeId('ana', ['ana']), 'ana-2');
  assert.equal(freeId('ana', ['ana', 'ana-2']), 'ana-3');
  assert.equal(freeId('admin', []), 'admin-2');
  assert.equal(freeId('company', []), 'company-2');
});

test('checkNewPerson: a Tailscale server needs a login, a Taskdesk network server makes one', () => {
  const ts = checkNewPerson({ name: 'Bob Brown', login: 'bob@example.com', admin: true }, people, false, 'abcd1234abcd1234');
  assert.deepEqual(ts, { ok: true, request: { rid: 'abcd1234abcd1234', id: 'bob-brown', name: 'Bob Brown', login: 'bob@example.com', admin: true, mesh: false } });
  const mesh = checkNewPerson({ name: 'Bob', login: 'ignored@example.com' }, people, true, 'abcd1234abcd1234');
  assert.deepEqual(mesh, { ok: true, request: { rid: 'abcd1234abcd1234', id: 'bob', name: 'Bob', login: 'bob@taskdesk.invalid', admin: false, mesh: true } });
});

test('checkNewPerson: says what to change', () => {
  const bad = (input: Parameters<typeof checkNewPerson>[0], mesh = false) => {
    const r = checkNewPerson(input, people, mesh, 'abcd1234abcd1234');
    assert.equal(r.ok, false);
    return (r as { error: string }).error;
  };
  assert.match(bad({ name: '' }), /name/);
  assert.match(bad({ name: '-rf', login: 'x@example.com' }), /dash/);
  assert.match(bad({ name: 'Tim', login: 'x@example.com' }), /name/);
  assert.match(bad({ name: '李雷', login: 'x@example.com' }), /letter/);
  assert.match(bad({ name: 'Bob' }), /Tailscale login/);
  assert.match(bad({ name: 'Bob', login: 'no at sign' }), /Tailscale login/);
  assert.match(bad({ name: 'Bob', login: '-x@example.com' }), /Tailscale login/);
  assert.match(bad({ name: 'Bob', login: 'ANA@example.com' }), /already/);
  assert.match(bad({ name: 'Admin', login: 'a@example.com' }), /reserved/);
});

test('parseAddStatus: keeps only what it can trust', () => {
  assert.deepEqual(parseAddStatus(null), { installed: false });
  assert.deepEqual(parseAddStatus('nope'), { installed: true });
  const st = parseAddStatus(
    JSON.stringify({ rid: 'abcd1234abcd1234', state: 'done', id: 'bob', name: 'Bob', code: 'taskdesk://join?control=https%3A%2F%2Fx.example&target=a%3A80&key=abc', at: 1_800_000_000, x: 1 }),
  );
  assert.deepEqual(st, { installed: true, rid: 'abcd1234abcd1234', state: 'done', id: 'bob', name: 'Bob', code: 'taskdesk://join?control=https%3A%2F%2Fx.example&target=a%3A80&key=abc', at: 1_800_000_000_000 });
  const odd = parseAddStatus(JSON.stringify({ rid: '../x', state: 'weird', id: 'Bad Id', code: 'javascript:alert(1)' }));
  assert.deepEqual(odd, { installed: true });
});

// The root script, run as the test user with stand-ins for add-person.sh, install-server.sh and mesh.sh.
const SCRIPT = path.resolve(import.meta.dirname, '../scripts/server/people-request.sh');
function run(req: unknown, opts: { mesh?: boolean; addFails?: boolean; people?: unknown } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-people-'));
  const data = path.join(dir, 'data');
  const state = path.join(dir, 'state');
  fs.mkdirSync(path.join(data, 'people'), { recursive: true });
  fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify(opts.people ?? { people: [{ id: 'tim', name: 'Tim', logins: ['tim@example.com'], admin: true }] }));
  const stub = (name: string, body: string) => {
    const f = path.join(dir, name);
    fs.writeFileSync(f, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    return f;
  };
  const add = stub('add.sh', opts.addFails ? 'echo "useradd: boom"; exit 1' : `echo "added $*" >> "${dir}/calls"`);
  const install = stub('install.sh', `echo "install MP=$TASKDESK_MULTIPLAYER" >> "${dir}/calls"`);
  const mesh = stub('mesh.sh', 'echo "noise"; echo "taskdesk://join?control=https%3A%2F%2Fx.example&target=a%3A80&key=k1"');
  const env = path.join(dir, 'env');
  fs.writeFileSync(env, opts.mesh ? 'TASKDESK_MESH_CONTROL=https://x.example\n' : 'OTHER=1\n');
  fs.writeFileSync(path.join(data, 'people', 'request.json'), typeof req === 'string' ? req : JSON.stringify(req));
  const r = spawnSync('bash', [SCRIPT, data], {
    encoding: 'utf8',
    env: { ...process.env, TASKDESK_PEOPLE_TEST: '1', TASKDESK_PEOPLE_STATE: state, TASKDESK_PEOPLE_ADD: add, TASKDESK_PEOPLE_INSTALL: install, TASKDESK_PEOPLE_MESH: mesh, TASKDESK_PEOPLE_ENV: env },
  });
  const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  const status = fs.existsSync(path.join(state, 'status.json')) ? JSON.parse(read(path.join(state, 'status.json'))) : null;
  return { r, status, calls: read(path.join(dir, 'calls')), requestLeft: fs.existsSync(path.join(data, 'people', 'request.json')) };
}
const REQ = { rid: 'abcd1234abcd1234', id: 'bob', name: 'Bob Brown', login: 'bob@example.com', admin: true, mesh: false };

test('people-request.sh: adds the person, runs install-server.sh, deletes the request', () => {
  const { r, status, calls, requestLeft } = run(REQ);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(requestLeft, false);
  assert.match(calls, /added bob --login bob@example.com --name Bob Brown --admin/);
  assert.match(calls, /install MP=1/);
  assert.equal(status.state, 'done');
  assert.equal(status.id, 'bob');
  assert.equal(status.code, undefined);
});

test('people-request.sh: on a Taskdesk network server the status carries the invite link', () => {
  const { r, status } = run({ ...REQ, login: 'bob@taskdesk.invalid', mesh: true, admin: false }, { mesh: true });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(status.state, 'done');
  assert.equal(status.code, 'taskdesk://join?control=https%3A%2F%2Fx.example&target=a%3A80&key=k1');
});

test('people-request.sh: a failing add-person.sh ends as failed with its last lines', () => {
  const { r, status, calls } = run(REQ, { addFails: true });
  assert.notEqual(r.status, 0);
  assert.equal(status.state, 'failed');
  assert.match(status.message, /add-person\.sh failed/);
  assert.match(status.message, /useradd: boom/);
  assert.doesNotMatch(calls, /install/);
});

test('people-request.sh: refuses requests that are odd, wrong for the server or already there', () => {
  const refused = (req: unknown, opts = {}, what: RegExp) => {
    const { r, status, calls } = run(req, opts);
    assert.notEqual(r.status, 0, JSON.stringify(req));
    assert.equal(status?.state, 'failed');
    assert.match(status.message, what);
    assert.equal(calls, '', 'add-person.sh must not run');
  };
  refused({ ...REQ, id: 'Bob; rm -rf /' }, {}, /valid person id/);
  refused({ ...REQ, id: 'admin' }, {}, /reserved/);
  refused({ ...REQ, name: '--sudo' }, {}, /valid name/);
  refused({ ...REQ, name: 'Bob\nBrown' }, {}, /valid name/);
  refused({ ...REQ, login: '-x@example.com' }, {}, /valid login/);
  refused({ ...REQ, login: 'a b@example.com' }, {}, /valid login/);
  refused({ ...REQ, admin: 'yes' }, {}, /admin flag/);
  refused({ ...REQ, rid: '../../x' }, {}, /valid id/);
  refused({ ...REQ, mesh: true, login: 'bob@taskdesk.invalid' }, {}, /network changed/);
  refused({ ...REQ, login: 'bob@example.com' }, { mesh: true }, /network changed/);
  refused({ ...REQ, mesh: true, login: 'someone@taskdesk.invalid' }, { mesh: true }, /login is bob@taskdesk\.invalid/);
  refused({ ...REQ, id: 'tim' }, {}, /already/);
  refused({ ...REQ, login: 'TIM@example.com' }, {}, /already/);
});

test('people-request.sh: nothing happens without a request file or with junk', () => {
  const { r, status } = run('not json at all');
  assert.notEqual(r.status, 0);
  assert.equal(status?.state, 'failed');
});
