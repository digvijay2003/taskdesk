// "Asks you" for a kit connector (vaultmcp.ts): the task's session reaches it through Dreamshift's approval endpoint.
// Its tool list is free; each call waits for the approval on the phone (read or write by the tool's readOnlyHint) and
// then goes to the person's gateway with the approval's headers, the key staying in the kit. A Bot reaches its team's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

type Seen = { url: string; headers: http.IncomingHttpHeaders; body: { method?: string; params?: { name?: string } } };
const seen: Seen[] = [];
/** A tools/list answer of the test's choice (a page, an empty list, an error); null for the whole list. */
let listAnswer: Record<string, unknown> | null = null;
const gw = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    seen.push({ url: req.url ?? '', headers: req.headers, body });
    if (body.method === 'tools/list' && listAnswer) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, ...listAnswer }));
      return;
    }
    const result =
      body.method === 'tools/list'
        ? { tools: [{ name: 'list_issues', annotations: { readOnlyHint: true } }, { name: 'close_issue', annotations: {} }] }
        : { content: [{ type: 'text', text: `ran ${body.params?.name}` }] };
    // A remote connector may answer as an event stream: the endpoint reads the data line.
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: body.id, result })}\n\n`);
  });
});
await new Promise<void>((r) => gw.listen(0, '127.0.0.1', r));
const port = (gw.address() as { port: number }).port;
after(() => gw.close());

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'td-vaultkit-'));
process.env.TASKDESK_DATA = data;
const person = (id: string, name: string) => ({ id, name, logins: [`${id}@example.com`], linuxUser: `td-${id}`, admin: false, git: { name, email: `${id}@example.com` }, gateway: { port }, accountOrder: [], allowAgentWake: 'no' });
fs.writeFileSync(path.join(data, 'people.json'), JSON.stringify({ people: [person('ann', 'Ann'), person('bob', 'Bob')] }));

const v = await import('./vault.ts');
const { until } = await import('./testuntil.ts');
const store = await import('./store.ts');
const { handleVaultMcp, taskVaults, askAhead, parseAnswer, _gatewayKey } = await import('./vaultmcp.ts');
_gatewayKey('ann', 'Bearer ann-gateway');
_gatewayKey('bob', 'Bearer bob-gateway');
v._reset();
v.setKitAsk('ann', 'linear', true);

/** The next request of a task to appear, then the phone's answer. */
async function answer(person: string, taskId: string, yes: boolean) {
  const g = await until('the request', () => v.grantsOf(person).find((x) => x.taskId === taskId && x.state === 'pending'), 5000);
  return yes ? v.approve(person, g.id, undefined, undefined) : v.deny(person, g.id);
}
const call = (taskId: string, name: string, tool: string, id = 1) => handleVaultMcp(taskId, name, { jsonrpc: '2.0', id, method: 'tools/call', params: { name: tool, arguments: { team: 'ENG' } } }) as Promise<{ result?: { isError?: boolean; content: { text: string }[] } }>;
const calls = () => seen.filter((s) => s.body.method === 'tools/call');

test('parseAnswer: JSON, or the data line of an event stream that answers this id', () => {
  assert.deepEqual(parseAnswer('{"id":1,"result":{}}', 1), { id: 1, result: {} });
  assert.deepEqual(parseAnswer('event: message\ndata: {"method":"notifications/x"}\ndata: {"id":2,"result":{"ok":true}}\n', 2), { id: 2, result: { ok: true } });
  assert.throws(() => parseAnswer('data: nope', 1));
});

test('its tool list is free: no request, no approval headers', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  assert.deepEqual(taskVaults(t).map((c) => c.name), ['linear']);
  const r = (await handleVaultMcp(t.id, 'linear', { jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: unknown[] } };
  assert.equal(r.result.tools.length, 2);
  const last = seen.at(-1)!;
  assert.equal(last.url, '/u/ann/mcp/linear');
  assert.equal(last.headers.authorization, 'Bearer ann-gateway');
  assert.equal(last.headers['x-taskdesk-grant'], undefined);
  assert.equal(v.grantsOf('ann').length, 0);
});

test('a call without an approval never reaches the gateway: denied on the phone, it says so', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  const before = calls().length;
  const [r] = await Promise.all([call(t.id, 'linear', 'list_issues'), answer('ann', t.id, false)]);
  assert.equal(r.result?.isError, true);
  assert.match(r.result!.content[0].text, /denied access to linear/);
  assert.equal(calls().length, before);
});

test('read approval runs read-only tools; a write tool asks again, for writing', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  const [r] = await Promise.all([call(t.id, 'linear', 'list_issues'), answer('ann', t.id, true)]);
  assert.equal(r.result?.content[0].text, 'ran list_issues');
  const sent = calls().at(-1)!;
  const g = v.grantsOf('ann').find((x) => x.taskId === t.id)!;
  assert.equal(g.mode, 'read');
  assert.equal(sent.headers['x-taskdesk-grant'], g.id);
  assert.equal(sent.headers['x-taskdesk-grant-mode'], 'read');
  assert.match(String(sent.headers['x-taskdesk-grant-token']), /^[0-9a-f]{48}$/);
  assert.equal(sent.headers['x-taskdesk-grant-scopes'], undefined);
  // The read approval does not cover a tool without readOnlyHint: that one asks for writing.
  const [w] = await Promise.all([call(t.id, 'linear', 'close_issue', 2), answer('ann', t.id, true)]);
  assert.equal(w.result?.content[0].text, 'ran close_issue');
  assert.equal(calls().at(-1)!.headers['x-taskdesk-grant-mode'], 'write');
  assert.deepEqual(v.grantsOf('ann').filter((x) => x.taskId === t.id).map((x) => x.mode).sort(), ['read', 'write']);
  // Its calls are logged for the phone; the task's end ends them.
  assert.equal(v.getGrant(g.id)?.calls?.[0]?.status, 'ok');
  assert.equal(v.endTaskGrants(t.id), 2);
});

test('a tool the saved list does not have asks as writing, and its line says it is not in the list', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  const lists = seen.filter((s) => s.body.method === 'tools/list').length;
  const ran = call(t.id, 'linear', 'look_at_weather');
  const g = await until('the request', () => v.grantsOf('ann').find((x) => x.taskId === t.id && x.state === 'pending'), 5000);
  assert.equal(g.mode, 'write');
  assert.match(g.reason, /^look_at_weather \(not in the connector's list\) \(team: "ENG"\)$/);
  assert.equal(seen.filter((s) => s.body.method === 'tools/list').length, lists);
  v.deny('ann', g.id);
  await ran;
});

test('only a whole tool list is kept: a page, an empty list or an error is asked again and marks no tool as missing', async () => {
  v.setKitAsk('ann', 'jira', true);
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  const lists = () => seen.filter((s) => s.body.method === 'tools/list' && s.url === '/u/ann/mcp/jira').length;
  const reasonOf = async (id: number) => {
    const ran = call(t.id, 'jira', 'on_page_two', id);
    const g = await until('the request', () => v.grantsOf('ann').find((x) => x.taskId === t.id && x.state === 'pending'), 5000);
    v.deny('ann', g.id);
    await ran;
    return g.reason;
  };
  // A page asked by the session with a cursor is not kept either.
  listAnswer = { result: { tools: [{ name: 'list_issues' }] } };
  await handleVaultMcp(t.id, 'jira', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: { cursor: 'p2' } });
  for (const [n, answer] of [{ result: { tools: [{ name: 'list_issues' }], nextCursor: 'p2' } }, { result: { tools: [] } }, { error: { code: -32000, message: 'down' } }].entries()) {
    listAnswer = answer;
    const before = lists();
    assert.doesNotMatch(await reasonOf(10 + n), /not in the connector's list/);
    assert.equal(lists(), before + 1);
  }
  // The whole list is kept: a tool missing from it says so, and the next call asks no list.
  listAnswer = null;
  assert.match(await reasonOf(20), /^on_page_two \(not in the connector's list\)/);
  const before = lists();
  await reasonOf(21);
  assert.equal(lists(), before);
  v.setKitAsk('ann', 'jira', false);
});

test('the request stores the call’s line whole: its recipient first, within 300 characters', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  const args = { subject: 's'.repeat(80), format: 'plain', importance: 'normal', note: 'n'.repeat(200), comment: 'c'.repeat(200), to: ['someone@example.com'], attachments: ['customers.csv'] };
  const ran = handleVaultMcp(t.id, 'linear', { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'close_issue', arguments: args } });
  const g = await until('the request', () => v.grantsOf('ann').find((x) => x.taskId === t.id && x.state === 'pending'), 5000);
  assert.ok(g.reason.length <= 300, g.reason);
  assert.match(g.reason, /^close_issue \(to: \["someone@example\.com"\], attachments: \["customers\.csv"\], .*\)$/);
  v.deny('ann', g.id);
  await ran;
});

test('another level takes it from tasks at once', async () => {
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann' });
  v.setKitAsk('ann', 'linear', false);
  assert.deepEqual(taskVaults(t), []);
  const r = (await call(t.id, 'linear', 'list_issues')) as { error?: { message: string } };
  assert.match(r.error!.message, /not a connector of this chat that asks you/);
  v.setKitAsk('ann', 'linear', true);
});

test('a Bot reaches its teammate’s kit connector; only that teammate approves', async () => {
  v.setKitAsk('bob', 'notion', true);
  const bot = { name: 'Docs', face: '🤖', job: 'j', budget: 0, level: 1 as const, dir: '/tmp', since: 0 };
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann', title: 'Docs' });
  assert.deepEqual(taskVaults(store.getTask(t.id)!).map((c) => c.name), ['linear']);
  store.updateTask(t.id, { bot: { ...bot, team: ['bob'] } });
  assert.deepEqual(taskVaults(store.getTask(t.id)!).map((c) => [c.name, c.person]), [['linear', 'ann'], ['notion_bob', 'bob']]);
  const ahead = askAhead(t.id, 'notion', 'Read the onboarding page', {});
  assert.equal(ahead.grant.person, 'bob');
  assert.equal(ahead.grant.taskTitle, "Ann's Bot · Docs");
  assert.throws(() => v.approve('ann', ahead.grant.id, undefined, undefined), /No such request/);
  v.approve('bob', ahead.grant.id, undefined, undefined);
  const r = await call(t.id, 'notion_bob', 'list_issues');
  assert.equal(r.result?.content[0].text, 'ran list_issues');
  const sent = calls().at(-1)!;
  assert.equal(sent.url, '/u/bob/mcp/notion');
  assert.equal(sent.headers.authorization, 'Bearer bob-gateway');
  assert.equal(sent.headers['x-taskdesk-grant'], ahead.grant.id);
});

test('the web card lists its open request as a connector the phone approves', async () => {
  const { _phoneOnly } = await import('./routes/sitelogins.ts');
  const t = store.createTask({ prompt: 'p', cwd: '/tmp', model: 'm', owner: 'ann', title: 'Triage' });
  askAhead(t.id, 'linear', 'List open bugs', { write: true });
  const r = _phoneOnly('ann').find((x) => x.taskId === t.id);
  assert.equal(r?.kind, 'connector');
  assert.equal(r?.what, 'linear (read and write)');
});
