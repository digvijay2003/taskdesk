// The desktop app's saved servers: the shared list rules (web/servers.cases.json, as web, iOS and Android run them)
// and how server.json keeps the list (server.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const S = require('./servers.cjs');
const server = require('./server.cjs');

const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'web', 'servers.cases.json'), 'utf8'));
for (const c of cases.key) test(`serverKey: ${c.name}`, () => assert.equal(S.serverKey(c.in), c.out));
for (const c of cases.upsert) test(`upsertServer: ${c.name}`, () => assert.deepEqual(S.upsertServer(c.list, c.add), c.out));
for (const c of cases.remove) test(`removeServer: ${c.name}`, () => assert.deepEqual(S.removeServer(c.list, c.current, c.remove), c.out));
for (const c of cases.labels) test(`serverLabels: ${c.name}`, () => assert.deepEqual(S.serverLabels(c.list), c.out));

const NET = { control: 'https://192.0.2.10', target: 'taskdesk.mesh.internal:80', port: 41234 };

test('ids: the network by its control host, this computer as local, else the key', () => {
  assert.equal(S.idOf({ url: 'http://127.0.0.1:41234', mesh: NET }), 'net:192.0.2.10');
  assert.equal(S.idOf({ url: 'http://127.0.0.1:5270' }), 'local');
  assert.equal(S.idOf({ url: 'https://Home.Example.com:443' }), 'https://home.example.com');
});

test('migration: the one server of before becomes a list of one, this computer first when the app carries it', () => {
  const old = { url: 'https://home.example.com' };
  assert.deepEqual(S.listOf(old), [{ id: 'https://home.example.com', name: '', url: 'https://home.example.com' }]);
  assert.deepEqual(S.listOf(old, { local: true }).map((s) => s.id), ['local', 'https://home.example.com']);
  assert.deepEqual(S.listOf({}, { local: true }).map((s) => s.id), ['local']);
  assert.equal(S.currentOf({}, { local: true }), 'local');
  assert.equal(S.currentOf({}), null);
});

test('switching keeps every saved server and puts the picked one on top', () => {
  let j = S.withCurrent({}, { url: 'http://127.0.0.1:41234', mesh: NET });
  j = S.withCurrent(j, { url: 'https://home.example.com' });
  assert.equal(j.url, 'https://home.example.com');
  assert.equal(j.mesh, undefined);
  assert.equal(j.servers.length, 2);
  const back = S.switchTo(j, 'net:192.0.2.10');
  assert.equal(back.url, 'http://127.0.0.1:41234');
  assert.deepEqual(back.mesh, NET);
  assert.equal(back.servers.length, 2);
  assert.equal(S.switchTo(j, 'nope'), null);
});

test('removing: another one stays put, the current one hands over to the next, the last one leaves none', () => {
  let j = S.withCurrent({}, { url: 'https://a.example.com' });
  j = S.withCurrent(j, { url: 'https://b.example.com' });
  j = S.withCurrent(j, { url: 'https://c.example.com' });
  j = S.switchTo(j, 'https://b.example.com');
  const other = S.without(j, 'https://a.example.com');
  assert.equal(other.switched, false);
  assert.equal(other.json.url, 'https://b.example.com');
  const cur = S.without(j, 'https://b.example.com');
  assert.equal(cur.switched, true);
  assert.equal(cur.json.url, 'https://c.example.com');
  const one = S.withCurrent({}, { url: 'https://a.example.com' });
  const last = S.without(one, 'https://a.example.com');
  assert.deepEqual(last, { json: { servers: [] }, switched: true });
});

test('a server name cut at 80 keeps a whole emoji, from named and from a stored file', () => {
  const long = `${'a'.repeat(79)}📅`;
  let j = S.withCurrent({}, { url: 'http://127.0.0.1:41234', mesh: NET });
  j = S.named(j, long);
  assert.equal(S.listOf(j)[0].name, 'a'.repeat(79), 'named never stores half an emoji');
  // An entry written by an older version or another tool is cleaned the same way when the file is read.
  const raw = { servers: [{ id: 'https://home.example.com', name: long, url: 'https://home.example.com' }] };
  assert.equal(S.listOf(raw)[0].name, 'a'.repeat(79));
});

test('view: labels, hosts and the current mark; this computer named', () => {
  let j = S.withCurrent({}, { url: 'http://127.0.0.1:41234', mesh: NET });
  j = S.named(j, 'Office');
  j = S.withCurrent(j, { url: 'https://home.example.com' });
  const v = S.view(j, { local: true, localName: 'This computer' });
  assert.deepEqual(v, {
    current: 'https://home.example.com',
    list: [
      { id: 'local', name: 'This computer', host: '', current: false },
      { id: 'net:192.0.2.10', name: 'Office', host: '192.0.2.10', current: false },
      { id: 'https://home.example.com', name: 'home.example.com', host: 'home.example.com', current: true },
    ],
  });
});

test('server.json: every write keeps the list, a migration runs once, switch and remove', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-servers-'));
  const file = path.join(dir, 'server.json');
  try {
    fs.writeFileSync(file, JSON.stringify({ url: 'https://old.example.com' }));
    assert.equal(server.migrate(file, { local: true }), true);
    assert.equal(server.migrate(file, { local: true }), false);
    assert.deepEqual(server.savedServers(file, { local: true }).list.map((s) => [s.id, s.current]), [['local', false], ['https://old.example.com', true]]);

    server.writeMesh(file, NET);
    assert.equal(server.read(file), 'http://127.0.0.1:41234');
    server.nameCurrent(file, 'Office');
    server.write(file, 'https://new.example.com');
    assert.equal(server.readMesh(file), null);
    assert.deepEqual(server.savedServers(file).list.map((s) => s.name), ['This computer', 'old.example.com', 'Office', 'new.example.com']);

    // Back to the network server: its port and name are still there, no new join.
    assert.equal(server.switchSaved(file, 'net:192.0.2.10'), true);
    assert.deepEqual(server.readMesh(file), NET);
    assert.equal(server.switchSaved(file, 'nope'), false);

    // The Chrome relay port of a server stays when the network writes it again.
    server.writeMesh(file, { ...NET, chromePort: 42000 });
    server.switchSaved(file, 'https://old.example.com');
    server.switchSaved(file, 'net:192.0.2.10');
    server.writeMesh(file, NET);
    assert.equal(server.readMesh(file).chromePort, 42000);

    const r = server.removeSaved(file, 'net:192.0.2.10');
    assert.equal(r.switched, true);
    assert.equal(r.entry.mesh.control, NET.control);
    assert.equal(server.read(file), 'https://new.example.com');
    assert.equal(server.savedServers(file).list.length, 3);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server.json: a removed server names the address whose page storage goes, unless another one still opens there', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-servers-'));
  const file = path.join(dir, 'server.json');
  try {
    server.write(file, 'https://a.example.com');
    server.write(file, 'http://127.0.0.1:41234');
    server.writeMesh(file, NET);
    assert.equal(server.removeSaved(file, 'https://a.example.com').origin, 'https://a.example.com');
    // The network server opens at its proxy address, which the plain entry still has: that storage stays.
    assert.equal(server.removeSaved(file, 'net:192.0.2.10').origin, null);
    assert.equal(server.removeSaved(file, 'http://127.0.0.1:41234').origin, 'http://127.0.0.1:41234');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server.json: a created server keeps its cloud entry only while it is the same server', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-servers-'));
  const file = path.join(dir, 'server.json');
  try {
    server.writeMesh(file, { ...NET, cloud: { provider: 'hetzner', id: '123', name: 'td', ip: '192.0.2.10' } });
    server.write(file, 'https://other.example.com');
    assert.equal(server.readCloud(file), null);
    server.switchSaved(file, 'net:192.0.2.10');
    assert.equal(server.readCloud(file)?.id, '123');
    server.writeMesh(file, { ...NET, target: 'another.mesh.internal:80' });
    assert.equal(server.readCloud(file), null);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).servers.find((s) => s.id === 'net:192.0.2.10').cloud, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
