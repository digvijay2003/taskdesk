// "Bring my claude.ai connectors" (claudelogin.ts): a full Claude login of a person's own account, kept and renewed by
// Dreamshift, whose owner's turns get the scopes so Claude Code loads their claude.ai connectors. Anthropic's token
// endpoint is a fake here.
import { test } from 'node:test';
import { until } from './testuntil.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-claudelogin-'));
const data = path.join(dir, 'data');
fs.mkdirSync(data);
process.env.TASKDESK_DATA = data;
process.env.HOME = dir;
process.env.TASKDESK_MODE = 'server';
process.env.TASKDESK_ACCOUNT_USAGE = 'off';
process.env.TASKDESK_SECRETS_DIR = path.join(dir, 'secrets');
for (const k of Object.keys(process.env)) if (k.startsWith('TASKDESK_ACCOUNT_') && k !== 'TASKDESK_ACCOUNT_USAGE') delete process.env[k];
const person = (id: string, admin: boolean) => ({ id, name: id, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin, git: { name: id, email: `${id}@example.com` }, gateway: { port: 1 }, accountOrder: [], allowAgentWake: 'notify' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('sam', true), person('kim', false)] }));

const login = await import('./claudelogin.ts');
const accounts = await import('./accounts.ts');
const store = await import('./tokenstore.ts');

const FULL = login.FULL_SCOPES.join(' ');
type Call = Record<string, string>;
const calls: Call[] = [];
let answer: (b: Call) => { status: number; body: unknown } = () => ({ status: 500, body: {} });
login._setLoginFetch((async (_url: string, init: { body: string }) => {
  const b = JSON.parse(init.body) as Call;
  calls.push(b);
  const r = answer(b);
  return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
}) as unknown as typeof fetch);
let n = 0;
const token = () => `sk-ant-oat01-${'a'.repeat(30)}${++n}`;
const grant = (email: string, scope = FULL, expires = 8 * 3600) => () => ({ status: 200, body: { access_token: token(), refresh_token: `rt-${n}`, expires_in: expires, scope, account: { email_address: email } } });
const sam = { person: 'sam', actor: { kind: 'person' as const, person: 'sam' } };
const kim = { person: 'kim', actor: { kind: 'person' as const, person: 'kim' } };
const urlOf = (v: { url: string | null }) => new URL(v.url!);

test('the sign-in link is Claude Code\'s own: claude.ai page, manual code, PKCE, the connector scope', () => {
  const u = new URL(login.authorizeUrl('chal', 'st', 'ann@example.com'));
  assert.equal(u.origin + u.pathname, 'https://claude.com/cai/oauth/authorize');
  assert.equal(u.searchParams.get('code'), 'true');
  assert.equal(u.searchParams.get('redirect_uri'), 'https://platform.claude.com/oauth/code/callback');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('state'), 'st');
  assert.equal(u.searchParams.get('login_hint'), 'ann@example.com');
  assert.ok(u.searchParams.get('scope')!.split(' ').includes('user:mcp_servers'));
  assert.deepEqual(login.splitCode(' abc#def '), { code: 'abc', state: 'def' });
  assert.deepEqual(login.splitCode('abc'), { code: 'abc', state: null });
});

test('Kim adds her own account with connectors: hers alone, first in her order, her turns get the scopes', async () => {
  const v = await accounts.startAddAccount(kim, { email: 'Kim@example.com', connectors: true });
  assert.equal(v.state, 'url');
  const state = urlOf(v).searchParams.get('state')!;
  answer = grant('kim@example.com');
  await assert.rejects(accounts.addAccountCodeAny(kim, v.id, 'the-code-123#other-state'), /another sign-in/);
  const done = await accounts.addAccountCodeAny(kim, v.id, `the-code-123#${state}`);
  assert.equal(done.state, 'done', done.message);
  const ex = calls.at(-1)!;
  assert.equal(ex.grant_type, 'authorization_code');
  assert.equal(ex.code, 'the-code-123');
  assert.ok(ex.code_verifier && ex.code_verifier.length >= 43);
  const id = done.accountId!;
  const a = accounts.accountByKeyMp(id)!;
  assert.equal(a.owner, 'kim');
  assert.deepEqual(a.sharedWith, []);
  assert.equal(a.full, true);
  assert.equal(accounts.accountOrderOf('kim')[0], id);
  const l = await accounts.loginFor('kim');
  assert.equal(l?.accountId, id);
  assert.match(l!.secrets.CLAUDE_CODE_OAUTH_TOKEN, /^sk-ant-oat01-/);
  assert.equal(l!.env?.CLAUDE_CODE_OAUTH_SCOPES, FULL, 'the scopes are plain env, the token a secret');
  assert.ok(!('CLAUDE_CODE_OAUTH_SCOPES' in l!.secrets));
  assert.equal(store.readFullLogin(id)!.refreshToken, `rt-${n}`);
  // Nobody else may use it, and an admin cannot share it.
  assert.equal(await accounts.loginFor('sam'), null);
  assert.throws(() => accounts.setAccountSharing(sam, id, { sharedWith: ['*'] }), /stays theirs alone/);
  assert.throws(() => accounts.setAccountSharing(sam, id, { owner: 'sam' }), /stays theirs alone/);
});

test('signed in as someone else, or without the connector scope: refused, nothing stored', async () => {
  let v = await accounts.startAddAccount(sam, { email: 'sam@example.com', connectors: true });
  answer = grant('other@example.com');
  let r = await accounts.addAccountCodeAny(sam, v.id, `code-12345678#${urlOf(v).searchParams.get('state')}`);
  assert.equal(r.state, 'failed');
  assert.match(r.message, /signed in as other@example\.com, not sam@example\.com/);
  v = await accounts.startAddAccount(sam, { email: 'sam@example.com', connectors: true });
  answer = grant('sam@example.com', 'user:inference');
  r = await accounts.addAccountCodeAny(sam, v.id, 'code-12345678');
  assert.equal(r.state, 'failed');
  assert.match(r.message, /no access to your claude\.ai connectors/);
  assert.equal(accounts.accountByKeyMp('sam@example.com'), null);
});

test('a shared company account stays as it is: the connectors login is an account of its own next to it', async () => {
  // The company's setup-token account for the same email, shared with everyone.
  const reg = (await import('./serveraccounts.ts'));
  const r = reg.loadRegistry();
  r.accounts.push({ id: 'team-example-com', label: 'TEAM_EXAMPLE_COM', email: 'team@example.com', plan: '', org: '', owner: 'company', sharedWith: ['*'] });
  reg.saveRegistry(r);
  accounts._resetRegistry();
  store.writeToken('team-example-com', `sk-ant-oat01-${'s'.repeat(30)}`);
  const v = await accounts.startAddAccount(sam, { email: 'team@example.com', connectors: true });
  answer = grant('team@example.com');
  const done = await accounts.addAccountCodeAny(sam, v.id, 'code-12345678');
  assert.equal(done.state, 'done', done.message);
  assert.equal(done.accountId, 'team-example-com-connectors');
  const company = accounts.accountByKeyMp('team-example-com')!;
  assert.deepEqual(company.sharedWith, ['*']);
  assert.ok(!company.full);
  assert.equal((await accounts.loginFor('sam'))?.accountId, 'team-example-com-connectors');
  // Kim keeps her own first; the company one has no scopes for anyone.
  assert.ok(!(await accounts.loginFor('kim', { accountPin: 'team-example-com' }))?.env);
});

test('an account already here, the person\'s own alone: the same account becomes the full login', async () => {
  const orderBefore = accounts.accountOrderOf('kim');
  const reg = await import('./serveraccounts.ts');
  const r = reg.loadRegistry();
  r.accounts.push({ id: 'kim-work-example-com', label: 'KIM_WORK', email: 'kim.work@example.com', plan: '', org: '', owner: 'kim', sharedWith: [] });
  reg.saveRegistry(r);
  accounts._resetRegistry();
  store.writeToken('kim-work-example-com', `sk-ant-oat01-${'w'.repeat(30)}`);
  // Only its owner may do it.
  await assert.rejects(accounts.startAddAccount(sam, { account: 'kim-work-example-com', connectors: true }), /Only its owner/);
  const v = await accounts.startAddAccount(kim, { account: 'kim-work-example-com', connectors: true });
  assert.equal(urlOf(v).searchParams.get('login_hint'), 'kim.work@example.com');
  answer = grant('kim.work@example.com');
  const done = await accounts.addAccountCodeAny(kim, v.id, 'code-12345678');
  assert.equal(done.state, 'done', done.message);
  assert.equal(done.accountId, 'kim-work-example-com', 'no second account');
  assert.equal(accounts.accountByKeyMp('kim-work-example-com')!.full, true);
  assert.ok(store.readFullLogin('kim-work-example-com'));
  assert.equal(accounts.accountOrderOf('kim')[0], 'kim-work-example-com');
  // Kim's order as before, without it, for the tests below.
  accounts.removeAccountMp(kim, 'kim-work-example-com');
  accounts.setAccountOrder(kim, orderBefore);
  assert.deepEqual(accounts.accountOrderOf('kim'), orderBefore);
});

test('renewal: once, when the token ends within 3 h; parallel turns wait for the same one', async () => {
  const id = accounts.accountOrderOf('kim')[0];
  const before = store.readToken(id);
  const l = store.readFullLogin(id)!;
  store.writeFullLogin(id, before!, { ...l, expiresAt: Date.now() + 3600_000 });
  calls.length = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const first = grant('kim@example.com');
  answer = (b) => (assert.equal(b.grant_type, 'refresh_token'), first());
  const slow = login._setLoginFetch;
  slow((async (_u: string, init: { body: string }) => {
    calls.push(JSON.parse(init.body));
    await gate;
    const r = answer(JSON.parse(init.body));
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch);
  const both = Promise.all([accounts.loginFor('kim'), accounts.loginFor('kim')]);
  await until('both turns wait on one renewal', () => calls.length === 1);
  release();
  const [a, b] = await both;
  assert.equal(calls.length, 1, 'one renewal for both turns');
  assert.equal(calls[0].refresh_token, l.refreshToken);
  assert.equal(a!.secrets.CLAUDE_CODE_OAUTH_TOKEN, b!.secrets.CLAUDE_CODE_OAUTH_TOKEN);
  assert.notEqual(a!.secrets.CLAUDE_CODE_OAUTH_TOKEN, before);
  assert.ok(store.readFullLogin(id)!.expiresAt > Date.now() + 7 * 3600_000);
  // Fresh now: the next turn renews nothing.
  calls.length = 0;
  await accounts.loginFor('kim');
  assert.equal(calls.length, 0);
});

test('a login Claude ended for good: the account is marked, the turn goes on with the next account', async () => {
  const id = accounts.accountOrderOf('kim')[0];
  const l = store.readFullLogin(id)!;
  store.writeFullLogin(id, store.readToken(id)!, { ...l, expiresAt: 0 });
  let hits = 0;
  login._setLoginFetch((async () => {
    hits++;
    return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Refresh token has expired' }), { status: 400 });
  }) as unknown as typeof fetch);
  const next = await accounts.loginFor('kim');
  assert.equal(hits, 1, 'no second renewal attempt after invalid_grant');
  assert.equal(accounts.accountByKeyMp(id)!.rejected! > 0, true);
  assert.notEqual(next?.accountId, id);
});

test('an account that stopped being hers during the sign-in is never taken over', async () => {
  const v = await accounts.startAddAccount(kim, { email: 'race@example.com', connectors: true });
  // Meanwhile an admin adds the company's shared account of that email.
  const reg = await import('./serveraccounts.ts');
  const r = reg.loadRegistry();
  r.accounts.push({ id: 'race-example-com', label: 'RACE_EXAMPLE_COM', email: 'race@example.com', plan: '', org: '', owner: 'company', sharedWith: ['*'] });
  reg.saveRegistry(r);
  accounts._resetRegistry();
  login._setLoginFetch((async () => new Response(JSON.stringify(grant('race@example.com')().body), { status: 200 })) as unknown as typeof fetch);
  const done = await accounts.addAccountCodeAny(kim, v.id, 'code-12345678');
  assert.equal(done.state, 'failed');
  assert.match(done.message, /added meanwhile/);
  const a = accounts.accountByKeyMp('race-example-com')!;
  assert.equal(a.owner, 'company');
  assert.ok(!a.full);
  // A full flow is its starter's alone, also for an admin.
  const w = await accounts.startAddAccount(kim, { email: 'other2@example.com', connectors: true });
  assert.throws(() => accounts.addAccountStatus(sam, w.id), /No such sign-in/);
});

test('a refused token of a full login: renewed first, not marked rejected while the renewal works', async () => {
  const v = await accounts.startAddAccount(sam, { email: 'long@example.com', connectors: true });
  login._setLoginFetch((async () => new Response(JSON.stringify(grant('long@example.com')().body), { status: 200 })) as unknown as typeof fetch);
  const done = await accounts.addAccountCodeAny(sam, v.id, 'code-12345678');
  assert.equal(done.state, 'done', done.message);
  const id = done.accountId!;
  const before = store.readToken(id);
  calls.length = 0;
  login._setLoginFetch((async (_u: string, init: { body: string }) => {
    calls.push(JSON.parse(init.body));
    return new Response(JSON.stringify(grant('long@example.com')().body), { status: 200 });
  }) as unknown as typeof fetch);
  accounts.accountProblemHit(id, { reason: 'OAuth token has expired', auth: true }, 'sam');
  await until('the token renewed', () => store.readToken(id) !== before);
  assert.equal(calls[0]?.grant_type, 'refresh_token');
  assert.notEqual(store.readToken(id), before);
  const a = accounts.accountByKeyMp(id)!;
  assert.ok(!a.rejected, 'not rejected');
  assert.ok(!a.problem, 'no problem left');
});

test('a refused token of a full login whose renewal fails with invalid_grant: marked rejected at once', async () => {
  const v = await accounts.startAddAccount(sam, { email: 'revoked@example.com', connectors: true });
  login._setLoginFetch((async () => new Response(JSON.stringify(grant('revoked@example.com')().body), { status: 200 })) as unknown as typeof fetch);
  const done = await accounts.addAccountCodeAny(sam, v.id, 'code-12345678');
  assert.equal(done.state, 'done', done.message);
  const id = done.accountId!;
  let hits = 0;
  login._setLoginFetch((async () => {
    hits++;
    return new Response(JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been revoked' }), { status: 400 });
  }) as unknown as typeof fetch);
  accounts.accountProblemHit(id, { reason: 'OAuth token has expired', auth: true }, 'sam');
  await until('the account is marked rejected', () => (accounts.accountByKeyMp(id)?.rejected ?? 0) > 0);
  assert.equal(hits, 1, 'only one renewal attempt');
});
