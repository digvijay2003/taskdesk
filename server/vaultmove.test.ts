// Phone-held accounts (Google or Microsoft whose sign-in is on a phone) are on their way out (vault.ts
// PHONE_ACCOUNTS_UNTIL): they keep working until that date, nothing adds new ones, and "Sign in again on the server"
// moves each to the server's own connector at "Asks you".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

process.env.TASKDESK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vaultmove-'));
const v = await import('./vault.ts');
const L = await import('./logins.ts');
const { vaultRoute } = await import('./mobile.ts');

const TOKEN = 'ya29.fake-phone-minted-access-token';

test('the phone-held kind has a removal date at least three months out, and it has not passed yet', () => {
  assert.equal(v.PHONE_ACCOUNTS_UNTIL, '2027-06-30');
  // When this fails: remove the phone-held kind (the list next to PHONE_ACCOUNTS_UNTIL in vault.ts).
  assert.ok(Date.now() < Date.parse('2027-07-01'), 'PHONE_ACCOUNTS_UNTIL has passed: remove the phone-held accounts now');
});

test('an existing phone-held account still works until the date: request, approve with the phone token, use', async () => {
  v._reset();
  const acc = v._addAccount('alice', 'google', 'me@acme.example');
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'Mail', account: acc, reason: 'read one mail' });
  const waiting = v.waitFor(g.id, 5000);
  v.approve('alice', g.id, TOKEN, 3600);
  assert.equal((await waiting)?.state, 'active');
  assert.equal(v.accessOf(g.id)?.token, TOKEN);
  assert.ok(!fs.readFileSync(v._file, 'utf8').includes(TOKEN));
});

test('no add path: the phone route for new accounts answers 410 with a pointer to Connectors', async () => {
  v._reset();
  const res = await new Promise<{ status: number; body: string }>((resolve) => {
    const srv = http.createServer((req, r) => vaultRoute({ person: null, actor: { kind: 'system' } }, req, r, 'POST', ['api', 'vault', 'accounts']));
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      const req = http.request({ port, method: 'POST', host: '127.0.0.1', headers: { 'content-type': 'application/json' } }, (r) => {
        let b = '';
        r.on('data', (c) => (b += c));
        r.on('end', () => {
          srv.close();
          resolve({ status: r.statusCode ?? 0, body: b });
        });
      });
      req.end(JSON.stringify({ provider: 'google', email: 'x@acme.example', refreshToken: 'r' }));
    });
  });
  assert.equal(res.status, 410);
  assert.match(res.body, /Connectors/);
  assert.equal(v.accountsOf('').length + v.accountsOf('alice').length, 0);
  assert.equal('addAccount' in v, false);
  assert.equal('setVaultClient' in v, false);
});

test('moving to the server ends its accesses and leaves the connector at "Asks you" under the same name', async () => {
  v._reset();
  const acc = v._addAccount('alice', 'google', 'me@acme.example');
  const g = v.request({ person: 'alice', taskId: 't1', taskTitle: 'Mail', account: acc, reason: 'read one mail' });
  v.approve('alice', g.id, TOKEN, 3600);
  const pending = v.request({ person: 'alice', taskId: 't2', taskTitle: 'Mail', account: acc, reason: 'read another' });
  const moved = v.movedToServer('alice', acc.connector!);
  assert.equal(moved?.id, acc.id);
  assert.equal(v.accountsOf('alice').length, 0);
  // The kit's own connector of that name now asks first ("Asks you"): the same name, its credential on the server.
  assert.equal(v.accountOfConnector('alice', acc.connector!)?.kind, 'connector');
  assert.equal(v.getGrant(g.id)?.state, 'ended');
  assert.equal(v.getGrant(g.id)?.endedBy, 'moved');
  assert.equal(v.getGrant(pending.id)?.state, 'expired');
  assert.equal(v.accessOf(g.id), null);
  assert.deepEqual(v.kitAccountsOf('alice').map((a) => a.connector), [acc.connector!]);
  // Again (a second click, a retry): nothing changes.
  assert.equal(v.movedToServer('alice', acc.connector!), undefined);
  assert.deepEqual(v.kitAccountsOf('alice').map((a) => a.connector), [acc.connector!]);
});

test('the row of a phone-held account says to sign in again on the server; Google can from every device', () => {
  const s = L.summarize(
    {
      connectors: [
        { name: 'google-acme', kind: 'connector', protected: 'google', email: 'me@acme.example' },
        { name: 'microsoft-home', kind: 'connector', protected: 'microsoft', email: 'me@home.example' },
      ],
    } as never,
    [],
  );
  const google = s.connectors.find((c) => c.name === 'google-acme')!;
  const ms = s.connectors.find((c) => c.name === 'microsoft-home')!;
  for (const row of [google, ms]) {
    assert.equal(row.state, 'needs-login');
    assert.equal(row.error, L.PHONE_HELD);
    assert.match(row.error!, /2027-06-30/);
    assert.equal(L.reasonOf(row), 'Sign in again on the server');
  }
  assert.equal(google.canLogin, true);
  assert.equal(google.provider, 'google');
  assert.equal(ms.provider, 'microsoft');
});

test('a move the kit made but Dreamshift did not note is settled from the kit\'s list; "Never for agents" stays off', () => {
  v._reset();
  const acc = v._addAccount('alice', 'google', 'me@acme.example');
  const off = v._addAccount('alice', 'microsoft', 'me@home.example');
  v.setAccountLevel('alice', off.connector!, 'never');
  // The kit still knows the Microsoft one as phone-held: it stays.
  assert.equal(v.settleMoved('alice', [{ name: acc.connector! }, { name: off.connector!, protected: 'microsoft' }]), 1);
  assert.deepEqual(v.accountsOf('alice').map((a) => a.id), [off.id]);
  assert.deepEqual(v.kitAccountsOf('alice').map((a) => a.connector), [acc.connector]);
  // Moved at "Never for agents": no task gets it, so it does not ask either.
  v.movedToServer('alice', off.connector!);
  assert.deepEqual(v.kitAccountsOf('alice').map((a) => a.connector), [acc.connector]);
  assert.equal(v.settleMoved('alice', []), 0);
});
